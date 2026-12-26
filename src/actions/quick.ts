"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getWallets } from "@/actions/wallets";
import { getAutoRolloverBudgets } from "@/lib/budget-rollover";
import { buildNotices, type Notice } from "@/lib/notifications";
import { subMoney } from "@/lib/money";
import { listTags } from "@/lib/tags-db";
import { formatCurrency, getVNDateParts, toDate } from "@/lib/utils";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export interface QuickAddData {
  categories: { id: string; name: string; type: "INCOME" | "EXPENSE"; icon: string | null }[];
  wallets: { id: string; name: string; isDefault: boolean }[];
  labels: string[];
  templates: { id: string; name: string; type: "INCOME" | "EXPENSE"; amount: number; note: string | null; categoryId: string; walletId: string | null }[];
}

/** Danh mục thu / chi thường và ví cho hộp nhập nhanh (khoản nợ, đầu tư dùng form đầy đủ) */
export async function getQuickAddData(): Promise<QuickAddData> {
  const userId = await getUserId();
  const [categories, wallets, tags, templates] = await Promise.all([
    db.orm.public.Category.select("id", "name", "type", "icon").where({ userId, isHidden: false }).orderBy((c) => c.name.asc()).all(),
    db.orm.public.Wallet.select("id", "name", "isDefault").where({ userId }).orderBy((w) => w.createdAt.asc()).all(),
    listTags(userId),
    db.orm.public.TransactionTemplate.where({ userId }).orderBy((t) => t.createdAt.asc()).all(),
  ]);
  return {
    categories: (categories as any[])
      .filter((c) => c.type === "INCOME" || c.type === "EXPENSE")
      .map((c) => ({ id: c.id, name: c.name, type: c.type, icon: c.icon ?? null })),
    wallets: (wallets as any[]).map((w) => ({ id: w.id, name: w.name, isDefault: Boolean(w.isDefault) })),
    labels: tags.map((t) => t.name),
    templates: (templates as any[]).map((t) => ({
      id: t.id, name: t.name, type: t.type, amount: Number(t.amount), note: t.note ?? null, categoryId: t.categoryId,
      walletId: (wallets as any[]).some((w) => w.id === t.walletId) ? t.walletId : null,
    })),
  };
}

/** Số ngày theo lịch Việt Nam từ hôm nay tới mốc (âm = đã qua) */
function daysFromToday(value: unknown): number {
  const dayNumber = (v: Date) => {
    const { year, month, day } = getVNDateParts(v);
    return Date.UTC(year, month - 1, day) / 86_400_000;
  };
  return dayNumber(toDate(value as any)) - dayNumber(new Date());
}

export async function getNotifications(): Promise<Notice[]> {
  const userId = await getUserId();
  const { year, month } = getVNDateParts(new Date());
  const [budgets, wallets, debts, subs, sources] = await Promise.all([
    getAutoRolloverBudgets(userId, month, year),
    getWallets(),
    db.orm.public.Debt.where({ userId }).where((d) => d.status.neq("PAID")).where((d) => d.dueDate.isNotNull()).all(),
    db.orm.public.Subscription
      .select("id", "name", "status", "nextBillingDate", "remindDaysBefore")
      .where({ userId })
      .where((s) => s.status.in(["ACTIVE", "TRIAL"]))
      .all(),
    db.orm.public.CashFlowSource.select("id", "name", "amount", "nextExpectedDate").where({ userId, isActive: true }).all(),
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
    },
    formatCurrency
  );
}
