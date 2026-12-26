// Tài sản ròng hiện tại và lịch sử. Server-only — người gọi phải tự xác thực userId.
import { db } from "@/lib/db";
import { subMoney, sumMoney } from "@/lib/money";
import { withTotal, type NetWorth } from "@/lib/net-worth";
import { computeWalletScopeBalances, walletStatsDb } from "@/lib/tx-aggregates";
import { toVNDateInputValue } from "@/lib/utils";

export async function getNetWorth(userId: string): Promise<NetWorth> {
  const [wallets, stats, goals, deposits, investments, debts] = (await Promise.all([
    db.orm.public.Wallet.where({ userId }).all(),
    walletStatsDb(userId),
    db.orm.public.Goal.select("savedAmount").where({ userId }).all(),
    db.orm.public.TermDeposit.select("principal").where({ userId, status: "ACTIVE" }).all(),
    db.orm.public.Investment.select("quantity", "buyPrice", "currentPrice").where({ userId }).all(),
    db.orm.public.Debt.select("amount", "paidAmount", "direction").where({ userId }).where((d) => d.status.neq("PAID")).all(),
  ])) as [any[], Awaited<ReturnType<typeof walletStatsDb>>, any[], any[], any[], any[]];
  const scope = computeWalletScopeBalances(wallets, stats, "ALL");
  const remaining = (direction: string) =>
    sumMoney(debts.filter((d) => d.direction === direction).map((d) => Math.max(0, subMoney(d.amount, d.paidAmount))));
  return withTotal({
    cash: scope.walletTotal,
    goals: sumMoney(goals.map((g) => Number(g.savedAmount))),
    deposits: sumMoney(deposits.map((d) => Number(d.principal))),
    investments: sumMoney(investments.map((i) => Number(i.currentPrice ?? i.buyPrice) * Number(i.quantity))),
    receivables: remaining("OWED"),
    cardDebt: scope.creditDebt,
    payables: remaining("OWE"),
  });
}

/** Ghi số liệu của hôm nay (mỗi ngày một dòng, ghi lại trong ngày thì đè dòng cũ) */
export async function saveNetWorthSnapshot(userId: string): Promise<void> {
  const nw = await getNetWorth(userId);
  // Tài khoản chưa có gì: không tạo dòng toàn số 0
  if (Object.values(nw).every((v) => v === 0)) return;
  const values = Object.fromEntries(Object.entries(nw).map(([k, v]) => [k, String(v)])) as Record<keyof NetWorth, string>;
  const day = toVNDateInputValue();
  await db.orm.public.NetWorthSnapshot.upsert({ create: { userId, day, ...values }, update: values, conflictOn: { userId, day } });
}

export interface NetWorthPoint {
  day: string;
  assets: number;
  debts: number;
  total: number;
}

export async function getNetWorthHistory(userId: string): Promise<NetWorthPoint[]> {
  const rows = (await db.orm.public.NetWorthSnapshot.where({ userId }).orderBy((s) => s.day.asc()).all()) as any[];
  return rows.map((r) => {
    const debts = sumMoney([Number(r.cardDebt), Number(r.payables)]);
    return { day: r.day, debts, total: Number(r.total), assets: sumMoney([Number(r.total), debts]) };
  });
}
