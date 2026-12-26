// Giá thị trường và tỷ giá, lưu đệm trong bảng MarketPrice. Server-only.
import { db } from "@/lib/db";
import type { PriceSource } from "@/lib/asset-types";
import { toDate, toInstant } from "@/lib/utils";

const CACHE_MS = 15 * 60_000;
const TICKER = /^[A-Z0-9.]{1,15}$/;

async function getJson(url: string): Promise<any> {
  // Không gửi "accept: application/json": VNDirect trả JSON dưới dạng text/plain và sẽ báo 406
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error(`${new URL(url).host} trả về ${res.status}`);
  return res.json();
}

/** Giá đóng cửa gần nhất; VNDirect trả theo nghìn đồng */
async function vnStocks(tickers: string[]): Promise<Map<string, number>> {
  const now = Math.floor(Date.now() / 1000);
  const out = new Map<string, number>();
  const results = await Promise.allSettled(
    tickers.map(async (t) => {
      const data = await getJson(
        `https://dchart-api.vndirect.com.vn/dchart/history?resolution=D&symbol=${encodeURIComponent(t)}&from=${now - 14 * 86400}&to=${now}`
      );
      const close = Number(data?.c?.at?.(-1));
      if (close > 0) out.set(t, Math.round(close * 1000));
    })
  );
  for (const r of results) if (r.status === "rejected") console.error("Giá cổ phiếu:", r.reason);
  return out;
}

async function crypto(tickers: string[]): Promise<Map<string, number>> {
  const symbols = tickers.map((t) => encodeURIComponent(t.toLowerCase())).join(",");
  const data = await getJson(`https://api.coingecko.com/api/v3/simple/price?symbols=${symbols}&vs_currencies=vnd`);
  return new Map(tickers.flatMap((t) => (Number(data?.[t.toLowerCase()]?.vnd) > 0 ? [[t, Number(data[t.toLowerCase()].vnd)] as const] : [])));
}

/** Giá tiệm mua vào (số tiền nhận được nếu bán hôm nay), đồng / chỉ; PNJ trả theo nghìn đồng */
async function gold(codes: string[]): Promise<Map<string, number>> {
  const data = await getJson("https://edge-api.pnj.io/ecom-frontend/v1/get-gold-price?zone=00");
  const rows = (data?.data ?? []) as { masp: string; giamua: number }[];
  return new Map(rows.filter((r) => codes.includes(r.masp) && Number(r.giamua) > 0).map((r) => [r.masp, Number(r.giamua) * 1000]));
}

/** 1 đơn vị ngoại tệ = bao nhiêu đồng: tỷ giá chuyển khoản Vietcombank, dự phòng open.er-api.com */
async function fx(codes: string[]): Promise<Map<string, number>> {
  try {
    const res = await fetch("https://portal.vietcombank.com.vn/Usercontrols/TVPortal.TyGia/pXML.aspx?b=10", { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const xml = res.ok ? await res.text() : "";
    const out = new Map<string, number>();
    for (const m of xml.matchAll(/CurrencyCode="([A-Z]{3})"[^>]*?Transfer="([\d.,]+)"/g)) {
      const rate = Number(m[2].replaceAll(",", ""));
      if (codes.includes(m[1]) && rate > 0) out.set(m[1], rate);
    }
    if (out.size > 0) return out;
  } catch (err) {
    console.error("Tỷ giá Vietcombank:", err);
  }
  const { rates } = await getJson("https://open.er-api.com/v6/latest/USD");
  const vnd = Number(rates?.VND);
  return new Map(codes.flatMap((c) => (vnd > 0 && Number(rates[c]) > 0 ? [[c, vnd / Number(rates[c])] as const] : [])));
}

const FETCHERS = {
  VN_STOCK: { fetch: vnStocks, source: "vndirect" },
  CRYPTO: { fetch: crypto, source: "coingecko" },
  GOLD: { fetch: gold, source: "pnj" },
  FX: { fetch: fx, source: "vietcombank" },
} as const;
type Kind = keyof typeof FETCHERS;

/** Giá theo mã "LOẠI:MÃ" (VD: VN_STOCK:FPT, FX:USD). Nguồn lỗi thì dùng giá đã lưu gần nhất. */
export async function getMarketPrices(ids: string[]): Promise<Map<string, { price: number; fetchedAt: Date }>> {
  const wanted = [...new Set(ids)].filter((id) => TICKER.test(id.slice(id.indexOf(":") + 1)));
  if (wanted.length === 0) return new Map();
  const saved = (await db.orm.public.MarketPrice.where((p: any) => p.symbol.in(wanted)).all()) as any[];
  const out = new Map(saved.map((p) => [p.symbol as string, { price: Number(p.price), fetchedAt: toDate(p.fetchedAt) }]));

  const stale = wanted.filter((id) => !out.has(id) || Date.now() - out.get(id)!.fetchedAt.getTime() > CACHE_MS);
  const byKind = new Map<Kind, string[]>();
  for (const id of stale) {
    const [kind, code] = id.split(":") as [Kind, string];
    if (kind in FETCHERS) byKind.set(kind, [...(byKind.get(kind) ?? []), code]);
  }
  await Promise.all(
    [...byKind].map(async ([kind, codes]) => {
      const { fetch: load, source } = FETCHERS[kind];
      try {
        const now = new Date();
        for (const [code, price] of await load(codes)) {
          const values = { price: String(price), source, fetchedAt: toInstant(now) };
          await db.orm.public.MarketPrice.upsert({ create: { symbol: `${kind}:${code}`, ...values }, update: values, conflictOn: { symbol: `${kind}:${code}` } });
          out.set(`${kind}:${code}`, { price, fetchedAt: now });
        }
      } catch (err) {
        console.error(`Không lấy được giá ${kind}:`, err);
      }
    })
  );
  return out;
}

const symbolOf = (source: PriceSource, ticker: string) => (source.startsWith("GOLD") ? `GOLD:${ticker}` : `${source}:${ticker}`);

/** Cập nhật giá các khoản đầu tư có chọn nguồn giá. Người gọi phải tự xác thực userId. */
export async function updateInvestmentPrices(userId: string): Promise<{ updated: number; missing: string[] }> {
  const rows = ((await db.orm.public.Investment.where({ userId }).where((i) => i.priceSource.isNotNull()).all()) as any[]).map((r) => ({
    ...r,
    ticker: String(r.ticker ?? "").trim().toUpperCase(),
  }));
  const prices = await getMarketPrices(rows.map((r) => symbolOf(r.priceSource, r.ticker)));
  let updated = 0;
  const missing: string[] = [];
  for (const r of rows) {
    const found = prices.get(symbolOf(r.priceSource, r.ticker));
    if (!found) {
      missing.push(r.name);
      continue;
    }
    const price = r.priceSource === "GOLD_LUONG" ? found.price * 10 : found.price;
    updated += await db.orm.public.Investment
      .where({ id: r.id, userId })
      .updateAndCount({ currentPrice: String(price), priceUpdatedAt: toInstant(found.fetchedAt) });
  }
  return { updated, missing };
}
