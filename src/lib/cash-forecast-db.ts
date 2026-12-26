// Dữ liệu cho lịch dòng tiền và dự báo số dư. Server-only — người gọi phải tự xác thực userId.
import { buildCashEvents, projectBalance, type CashEvent, type Projection } from "@/lib/cash-projection";
import { getInstallmentMonthlyAmount, getInstallmentProgress, getWalletKind } from "@/lib/credit-card";
import { db } from "@/lib/db";
import { isRealFlow } from "@/lib/finance";
import { sumMoney } from "@/lib/money";
import {
  DEFAULT_USD_TO_VND,
  computeNextMonthForecast,
  vnMonthStart,
  vnYearMonth,
  type ForecastCashFlowSource,
  type ForecastDebt,
  type SubscriptionLike,
} from "@/lib/subscriptions";
import { toDate, toInstant } from "@/lib/utils";
import { getWalletsForUser } from "@/lib/wallets-db";

const HORIZON_DAYS = 365;

export interface CashForecast {
  startBalance: number;
  dailySpending: number;
  events: CashEvent[];
  projection: Projection;
}

export async function getCashForecast(userId: string, now = new Date()): Promise<CashForecast> {
  const cur = vnYearMonth(now);
  const [wallets, subs, sources, installments, debts, deposits, txs, categories, user] = (await Promise.all([
    getWalletsForUser(userId),
    db.orm.public.Subscription.where({ userId }).all(),
    db.orm.public.CashFlowSource.where({ userId }).all(),
    db.orm.public.CardInstallment.where({ userId }).all(),
    db.orm.public.Debt.where({ userId }).where((d) => d.status.neq("PAID")).all(),
    db.orm.public.TermDeposit.where({ userId, status: "ACTIVE" }).all(),
    db.orm.public.Transaction
      .select("amount", "type", "recordedAt", "note", "categoryId")
      .where({ userId })
      .where((t) => t.recordedAt.gte(toInstant(vnMonthStart(cur.year, cur.month - 3))))
      .all(),
    db.orm.public.Category.select("id", "type").where({ userId }).all(),
    db.orm.public.User.select("usdToVndRate").where({ id: userId }).first(),
  ])) as [any[], any[], any[], any[], any[], any[], any[], any[], any];

  const typeOf = new Map(categories.map((c) => [c.id, c.type as string]));
  const rate = Number(user?.usdToVndRate) || DEFAULT_USD_TO_VND;
  const subscriptions: SubscriptionLike[] = subs.map((s) => ({
    ...s,
    amount: Number(s.amount),
    exchangeRate: s.exchangeRate == null ? null : Number(s.exchangeRate),
    nextBillingDate: toDate(s.nextBillingDate),
  }));
  const cashFlowSources: ForecastCashFlowSource[] = sources.map((s) => ({
    id: s.id,
    name: s.name,
    amount: Number(s.amount),
    frequency: s.frequency,
    dayOfMonth: s.dayOfMonth ?? null,
    nextExpectedDate: toDate(s.nextExpectedDate),
    isActive: Boolean(s.isActive),
    isBill: Boolean(s.note?.startsWith("[BILL]")) || typeOf.get(s.categoryId) === "EXPENSE",
    categoryId: s.categoryId ?? null,
  }));
  const forecastDebts: ForecastDebt[] = debts.map((d) => ({
    id: d.id,
    person: d.person,
    amount: Number(d.amount),
    paidAmount: Number(d.paidAmount ?? 0),
    direction: d.direction,
    status: d.status,
    dueDate: d.dueDate ? toDate(d.dueDate) : null,
    note: d.note ?? null,
  }));

  const events = buildCashEvents({
    now,
    days: HORIZON_DAYS + 1,
    usdToVndRate: rate,
    sources: cashFlowSources,
    subscriptions,
    debts: forecastDebts,
    cards: wallets
      .filter((w) => getWalletKind(w) === "CREDIT")
      .map((w) => ({
        name: w.name,
        dueDate: w.credit?.statement?.dueDate ? toDate(w.credit.statement.dueDate) : null,
        remainingDue: Number(w.credit?.statement?.remainingDue ?? 0),
        dueDay: w.paymentDueDay ?? null,
        installments: installments
          .filter((i) => i.walletId === w.id)
          .map((i) => {
            const inst = { principal: Number(i.principal), months: Number(i.months), feeAmount: Number(i.feeAmount), startDate: toDate(i.startDate) };
            return { name: i.name, monthly: getInstallmentMonthlyAmount(inst), remaining: getInstallmentProgress(inst, w.statementDay, now).remainingAmount };
          }),
      })),
    deposits: deposits.map((d) => ({
      name: d.name,
      principal: Number(d.principal),
      annualRate: Number(d.annualRate),
      openedAt: toDate(d.openedAt),
      maturityAt: toDate(d.maturityAt),
      onMaturity: d.onMaturity,
    })),
  });

  // Chi sinh hoạt = trung bình 3 tháng đủ gần nhất trừ các khoản cố định đã có trong lịch
  const { layer3 } = computeNextMonthForecast({
    now,
    usdToVndRate: rate,
    subscriptions,
    cashFlowSources,
    transactions: txs
      .filter((t) => isRealFlow(t, typeOf.get(t.categoryId)))
      .map((t) => ({ amount: Number(t.amount), type: t.type, recordedAt: toDate(t.recordedAt) })),
  });
  const dailySpending = Math.round((layer3.estimatedVariableSpending * 12) / 365);
  const startBalance = sumMoney(wallets.filter((w) => getWalletKind(w) !== "CREDIT").map((w) => Number(w.currentBalance ?? 0)));
  return { startBalance, dailySpending, events, projection: projectBalance(startBalance, events, dailySpending, now, HORIZON_DAYS) };
}
