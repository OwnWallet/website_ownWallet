import { addMoney, subMoney, sumMoney } from "@/lib/money";

const DAY = 86_400_000;

export interface Flow {
  at: Date;
  /** Âm = bỏ tiền ra, dương = nhận về */
  amount: number;
}

/**
 * Lợi suất năm theo dòng tiền (XIRR), 0.12 = 12%/năm.
 * null khi chưa đủ 90 ngày (quy ra năm sẽ phóng đại) hoặc không có nghiệm.
 */
export function xirr(flows: Flow[], minDays = 90): number | null {
  if (!flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return null;
  const times = flows.map((f) => f.at.getTime());
  const start = Math.min(...times);
  if (Math.max(...times) - start < minDays * DAY) return null;
  const npv = (r: number) => flows.reduce((sum, f) => sum + f.amount / (1 + r) ** ((f.at.getTime() - start) / DAY / 365), 0);

  let lo = -0.9999;
  let hi = 100;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export interface TradeLog {
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  feeAmount: number;
  taxAmount: number;
  realizedPnl: number | null;
  recordedAt: Date;
}
export interface Holding {
  quantity: number;
  buyPrice: number;
  currentPrice: number;
  logs: TradeLog[];
  /** Cổ tức, lãi nhận bằng tiền */
  cashIncomes: { amount: number; recordedAt: Date }[];
}

export function holdingFlows(h: Holding, now: Date): Flow[] {
  return [
    ...h.logs.map((l) => ({
      at: l.recordedAt,
      amount: l.action === "BUY" ? -(l.quantity * l.price + l.feeAmount) : l.quantity * l.price - l.feeAmount - l.taxAmount,
    })),
    ...h.cashIncomes.map((i) => ({ at: i.recordedAt, amount: i.amount })),
    { at: now, amount: h.quantity * h.currentPrice },
  ];
}

export function portfolioSummary(holdings: Holding[], now: Date) {
  const invested = sumMoney(holdings.map((h) => h.quantity * h.buyPrice));
  const value = sumMoney(holdings.map((h) => h.quantity * h.currentPrice));
  return {
    invested,
    value,
    unrealized: subMoney(value, invested),
    realized: sumMoney(holdings.flatMap((h) => h.logs.map((l) => l.realizedPnl ?? 0))),
    income: sumMoney(holdings.flatMap((h) => h.cashIncomes.map((i) => i.amount))),
    xirr: xirr(holdings.flatMap((h) => holdingFlows(h, now))),
  };
}

export interface AllocationRow {
  assetType: string;
  value: number;
  percent: number;
  target: number | null;
  /** Dương = nên mua thêm, âm = nên bán bớt để về đúng tỷ lệ */
  rebalance: number | null;
}

export function allocation(values: { assetType: string; value: number }[], targets: Map<string, number>): AllocationRow[] {
  const byType = new Map<string, number>([...targets.keys()].map((t) => [t, 0]));
  for (const v of values) byType.set(v.assetType, addMoney(byType.get(v.assetType) ?? 0, v.value));
  const total = sumMoney([...byType.values()]);
  return [...byType]
    .map(([assetType, value]) => {
      const target = targets.size > 0 ? targets.get(assetType) ?? 0 : null;
      return {
        assetType,
        value,
        percent: total > 0 ? (value / total) * 100 : 0,
        target,
        rebalance: target === null ? null : Math.round((total * target) / 100 - value),
      };
    })
    .sort((a, b) => b.value - a.value);
}
