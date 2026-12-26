// Tổng hợp tiền giao dịch bằng SQL (GROUP BY + SUM) thay vì tải toàn bộ lịch sử về JS.
// Server-only — KHÔNG phải server action.
import { db } from "@/lib/db";
import { toInstant } from "@/lib/utils";
import { toCents, fromCents } from "@/lib/money";
import { TRANSFER_PREFIX } from "@/lib/finance";
import { getWalletKind } from "@/lib/credit-card";

export type WalletScope = string | null | undefined; // "ALL" | "UNASSIGNED" | walletId

/**
 * Các cột cần cho danh sách / báo cáo. KHÔNG gồm evidenceUrl: ảnh chứng từ lưu base64 trong DB (tới vài MB mỗi dòng),
 * chỉ tải khi mở xem (getTransactionEvidence).
 */
export const TX_LIST_COLUMNS = [
  "id", "amount", "note", "recordedAt", "createdAt", "type", "categoryId", "goalId", "walletId",
] as const;

/** Áp dụng lọc theo ví giống các trang (ALL = không lọc, UNASSIGNED = chưa gán ví) */
export function applyWalletScope<Q extends { where: (arg: any) => Q }>(query: Q, walletId: WalletScope): Q {
  if (!walletId || walletId === "ALL") return query;
  if (walletId === "UNASSIGNED") return query.where({ walletId: null });
  return query.where({ walletId });
}

export interface TypeSumRow {
  type: string;
  total: string | number | null;
}
export interface WalletTypeSumRow extends TypeSumRow {
  walletId: string | null;
  n?: number;
}

/** Tổng thu/chi (đơn vị xu) từ các dòng GROUP BY type; trừ phần chuyển khoản nếu có */
export function combineTypeSums(all: TypeSumRow[], transfers: TypeSumRow[] = []): { income: number; expense: number } {
  let income = 0;
  let expense = 0;
  for (const r of all) {
    if (r.type === "INCOME") income += toCents(r.total ?? 0);
    else if (r.type === "EXPENSE") expense += toCents(r.total ?? 0);
  }
  for (const r of transfers) {
    if (r.type === "INCOME") income -= toCents(r.total ?? 0);
    else if (r.type === "EXPENSE") expense -= toCents(r.total ?? 0);
  }
  return { income: fromCents(income), expense: fromCents(expense) };
}

export type WalletStat = { income: number; expense: number; transferIn: number; transferOut: number; txCount: number };

/**
 * Thống kê theo ví (đơn vị XU) từ 2 kết quả GROUP BY (walletId, type): toàn bộ & chỉ chuyển khoản.
 * income/expense = dòng tiền thật (không gồm chuyển khoản); transferIn/Out vẫn làm thay đổi số dư ví.
 * Ví null → khóa "UNASSIGNED".
 */
export function combineWalletStats(all: WalletTypeSumRow[], transfers: WalletTypeSumRow[]): Map<string, WalletStat> {
  const stats = new Map<string, WalletStat>();
  const get = (walletId: string | null) => {
    const key = walletId ?? "UNASSIGNED";
    let s = stats.get(key);
    if (!s) {
      s = { income: 0, expense: 0, transferIn: 0, transferOut: 0, txCount: 0 };
      stats.set(key, s);
    }
    return s;
  };
  for (const r of all) {
    const s = get(r.walletId);
    s.txCount += Number(r.n ?? 0);
    if (r.type === "INCOME") s.income += toCents(r.total ?? 0);
    else if (r.type === "EXPENSE") s.expense += toCents(r.total ?? 0);
  }
  for (const r of transfers) {
    const s = get(r.walletId);
    const cents = toCents(r.total ?? 0);
    if (r.type === "INCOME") {
      s.income -= cents;
      s.transferIn += cents;
    } else if (r.type === "EXPENSE") {
      s.expense -= cents;
      s.transferOut += cents;
    }
  }
  return stats;
}

function baseQuery(userId: string, opts: { before?: Date; upTo?: Date; walletId?: WalletScope; transfersOnly?: boolean }) {
  let q: any = db.orm.public.Transaction.where({ userId });
  if (opts.before) q = q.where((t: any) => t.recordedAt.lt(toInstant(opts.before)));
  if (opts.upTo) q = q.where((t: any) => t.recordedAt.lte(toInstant(opts.upTo)));
  if (opts.transfersOnly) q = q.where((t: any) => t.note.like(`${TRANSFER_PREFIX}%`));
  return applyWalletScope(q, opts.walletId);
}

/**
 * Tổng thu/chi theo bộ lọc thời gian & ví, tính trong DB.
 * @param excludeTransfers loại chuyển khoản nội bộ (giống cách các trang tính thu/chi thật)
 */
export async function sumIncomeExpenseDb(
  userId: string,
  opts: { before?: Date; upTo?: Date; walletId?: WalletScope; excludeTransfers?: boolean }
): Promise<{ income: number; expense: number }> {
  const agg = (q: any) => q.groupBy("type").aggregate((a: any) => ({ total: a.sum("amount") }));
  const [all, transfers] = await Promise.all([
    agg(baseQuery(userId, opts)),
    opts.excludeTransfers ? agg(baseQuery(userId, { ...opts, transfersOnly: true })) : Promise.resolve([]),
  ]);
  return combineTypeSums(all as TypeSumRow[], transfers as TypeSumRow[]);
}

/**
 * Thống kê theo ví — 2 truy vấn GROUP BY thay vì tải mọi giao dịch.
 * Không truyền mốc thời gian = toàn bộ lịch sử (số dư hiện tại);
 * `before` = trước một thời điểm (số dư đầu kỳ); `upTo` = đến hết một thời điểm (số dư cuối kỳ).
 */
export async function walletStatsDb(
  userId: string,
  opts: { before?: Date; upTo?: Date } = {}
): Promise<Map<string, WalletStat>> {
  const agg = (q: any) =>
    q.groupBy("walletId", "type").aggregate((a: any) => ({ total: a.sum("amount"), n: a.count() }));
  const [all, transfers] = await Promise.all([
    agg(baseQuery(userId, opts)),
    agg(baseQuery(userId, { ...opts, transfersOnly: true })),
  ]);
  return combineWalletStats(all as WalletTypeSumRow[], transfers as WalletTypeSumRow[]);
}


export interface ScopeWallet {
  id: string;
  type?: string | null;
  bankName?: string | null;
  name?: string | null;
  balance?: number | string | null;
}

export interface WalletScopeBalances {
  /** Tổng số dư các tài khoản tiền (BANK + CASH) trong phạm vi — KHÔNG gồm thẻ tín dụng, KHÔNG gồm giao dịch chưa gán ví */
  walletTotal: number;
  /** Tổng dư nợ thẻ tín dụng trong phạm vi (luôn ≥ 0), tính riêng */
  creditDebt: number;
  /** Tổng số dư (có dấu) của các thẻ tín dụng trong phạm vi — âm = đang nợ */
  creditBalance: number;
  /** Thu − chi (gồm chuyển khoản) của các giao dịch chưa gán ví — chỉ khi phạm vi là ALL hoặc UNASSIGNED */
  unassignedNet: number;
  /** Con số chính để hiển thị cho phạm vi: ALL/BANK/CASH → walletTotal, CREDIT → creditBalance, UNASSIGNED → unassignedNet */
  scopeBalance: number;
  /** Loại phạm vi đang xem */
  scopeKind: "ALL" | "UNASSIGNED" | "BANK" | "CASH" | "CREDIT" | "NONE";
}

/** Biến động số dư (xu) của một khóa ví trong thống kê */
function movementCents(stats: Map<string, WalletStat>, key: string): number {
  const s = stats.get(key);
  return s ? s.income - s.expense + s.transferIn - s.transferOut : 0;
}

/**
 * Số dư theo phạm vi ví, tính hoàn toàn bằng xu (số nguyên) — dùng chung cho /wallets, /dashboard,
 * /reports, /transactions để các con số luôn khớp nhau.
 *
 * - Tổng tiền ví chỉ cộng tài khoản BANK + CASH (kể cả số dư âm), giống tổng trên /wallets.
 * - Dư nợ thẻ tín dụng (CREDIT) tính riêng, không cộng/trừ vào tổng tiền ví.
 * - Giao dịch chưa gán ví (UNASSIGNED) tách riêng.
 *
 * @param wallets ví thô (balance = số dư ban đầu)
 * @param stats kết quả `walletStatsDb` (đơn vị xu) tại mốc thời gian cần tính
 * @param scope "ALL" | "UNASSIGNED" | walletId
 */
export function computeWalletScopeBalances(
  wallets: ScopeWallet[],
  stats: Map<string, WalletStat>,
  scope: WalletScope
): WalletScopeBalances {
  const isAll = !scope || scope === "ALL";
  let walletCents = 0;
  let creditBalanceCents = 0;
  let creditDebtCents = 0;
  let scopeKind: WalletScopeBalances["scopeKind"] = isAll ? "ALL" : scope === "UNASSIGNED" ? "UNASSIGNED" : "NONE";

  for (const w of wallets) {
    if (!isAll && w.id !== scope) continue;
    const kind = getWalletKind(w);
    if (!isAll) scopeKind = kind;
    const balance = toCents(w.balance ?? 0) + movementCents(stats, w.id);
    if (kind === "CREDIT") {
      creditBalanceCents += balance;
      creditDebtCents += Math.max(0, -balance);
    } else {
      walletCents += balance;
    }
  }

  const unassignedCents = isAll || scope === "UNASSIGNED" ? movementCents(stats, "UNASSIGNED") : 0;
  const scopeCents =
    scopeKind === "CREDIT" ? creditBalanceCents : scopeKind === "UNASSIGNED" ? unassignedCents : walletCents;

  return {
    walletTotal: fromCents(walletCents),
    creditDebt: fromCents(creditDebtCents),
    creditBalance: fromCents(creditBalanceCents),
    unassignedNet: fromCents(unassignedCents),
    scopeBalance: fromCents(scopeCents),
    scopeKind,
  };
}
