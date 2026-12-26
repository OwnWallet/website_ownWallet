// Những việc cần chú ý của một người dùng. Server-only — người gọi phải tự xác thực userId.
import { getAutoRolloverBudgets } from "@/lib/budget-rollover";
import { db } from "@/lib/db";
import { subMoney } from "@/lib/money";
import { buildNotices, type Notice } from "@/lib/notifications";
import { formatCurrency, getVNDateParts, toDate } from "@/lib/utils";
import { getWalletsForUser } from "@/lib/wallets-db";

/** Số ngày theo lịch Việt Nam từ hôm nay tới mốc (âm = đã qua) */
export function daysFromToday(value: unknown): number {
  const dayNumber = (v: Date) => {
    const { year, month, day } = getVNDateParts(v);
    return Date.UTC(year, month - 1, day) / 86_400_000;
  };
  return dayNumber(toDate(value as any)) - dayNumber(new Date());
}

export async function getNoticesForUser(userId: string): Promise<Notice[]> {
  const { year, month } = getVNDateParts(new Date());
  const [budgets, wallets, debts, subs, sources, deposits] = await Promise.all([
    getAutoRolloverBudgets(userId, month, year),
    getWalletsForUser(userId),
    db.orm.public.Debt.where({ userId }).where((d) => d.status.neq("PAID")).where((d) => d.dueDate.isNotNull()).all(),
    db.orm.public.Subscription
      .select("id", "name", "status", "nextBillingDate", "remindDaysBefore")
      .where({ userId })
      .where((s) => s.status.in(["ACTIVE", "TRIAL"]))
      .all(),
    db.orm.public.CashFlowSource.select("id", "name", "amount", "nextExpectedDate").where({ userId, isActive: true }).all(),
    db.orm.public.TermDeposit.select("id", "name", "maturityAt").where({ userId, status: "ACTIVE" }).all(),
  ]);

  return buildNotices(
    {
      budgets: budgets.budgets.map((b) => ({
        id: b.id,
        name: b.category?.name ?? "Chung",
        percent: b.percent,
        spent: b.spent,
        limit: b.limitAmount,
      })),
      cards: (wallets as any[])
        .filter((w) => ["DUE_SOON", "OVERDUE"].includes(w.credit?.statement?.status))
        .map((w) => ({
          id: w.id,
          name: w.name,
          daysUntilDue: w.credit.statement.daysUntilDue,
          remainingDue: w.credit.statement.remainingDue,
        })),
      debts: (debts as any[]).map((d) => ({
        id: d.id,
        person: d.person,
        direction: d.direction,
        remaining: subMoney(d.amount, d.paidAmount),
        daysUntilDue: daysFromToday(d.dueDate),
      })),
      subscriptions: (subs as any[])
        .map((s) => ({
          id: s.id,
          name: s.name,
          isTrial: s.status === "TRIAL",
          daysUntilDue: daysFromToday(s.nextBillingDate),
          remind: Number(s.remindDaysBefore ?? 3),
        }))
        .filter((s) => s.daysUntilDue <= s.remind),
      sources: (sources as any[]).map((s) => ({
        id: s.id,
        name: s.name,
        amount: Number(s.amount),
        daysUntilDue: daysFromToday(s.nextExpectedDate),
      })),
      deposits: (deposits as any[]).map((d) => ({ id: d.id, name: d.name, daysUntilDue: daysFromToday(d.maturityAt) })),
    },
    formatCurrency
  );
}
