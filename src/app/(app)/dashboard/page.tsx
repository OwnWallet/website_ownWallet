import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getWallets } from "@/actions/wallets";
import { getAutoRolloverBudgets } from "@/lib/budget-rollover";
import { formatCurrency, formatCurrencyCompact, formatDateTime, calcPercent, formatMetric, getFilterDateRange, getVNDateParts, toInstant, toDate, serializeData, maskAccountNumber } from "@/lib/utils";
import { BUDGET_WARNING_THRESHOLD } from "@/lib/constants";
import { isRealFlow, percentOf } from "@/lib/finance";
import { getCreditDebt, getWalletKind } from "@/lib/credit-card";
import { addMoney, subMoney, sumMoney } from "@/lib/money";
import { TX_LIST_COLUMNS, applyWalletScope, walletStatsDb, computeWalletScopeBalances } from "@/lib/tx-aggregates";
import { TrendingUp, TrendingDown, Wallet, AlertTriangle, ArrowUpRight, ArrowDownLeft, CreditCard, Repeat } from "lucide-react";
import Link from "next/link";
import { DashboardChart } from "@/components/ui/DashboardChart";
import { Card } from "@/components/ui/card";
import { SpendingPieChart } from "@/components/dashboard/SpendingPieChart";
import { CashFlowTrendChart } from "@/components/dashboard/CashFlowTrendChart";
import { FinancialHealthScore } from "@/components/dashboard/FinancialHealthScore";
import { FitAmount } from "@/components/ui/fit-amount";
import { loadRecurringPatterns } from "@/lib/recurring-db";
import { upcomingRecurring, daysUntil } from "@/lib/recurring-detector";
import { getUpcomingSubscriptionsForDashboard } from "@/actions/subscriptions";
import { UpcomingSubscriptionsBanner } from "@/components/dashboard/UpcomingSubscriptionsBanner";

async function getDashboardData(
  userId: string,
  from: Date,
  to: Date,
  month: number | "ALL",
  year: number,
  walletId?: string
) {
  const toInstantVal = toInstant(to);

  // Xác định khoảng thời gian kỳ liền trước (ví dụ: Tháng 9/2026 khi đang xem Tháng 10/2026)
  const prevRange =
    month === "ALL"
      ? getFilterDateRange("ALL", year - 1)
      : getFilterDateRange(month === 1 ? 12 : month - 1, month === 1 ? year - 1 : year);

  try {

    // 6-month historical data for cash flow trend (chuẩn hóa theo múi giờ Việt Nam UTC+7)
    const { year: anchorYear, month: anchorMonth } = getVNDateParts(from);
    const sixMonthsDate = new Date(Date.UTC(anchorYear, anchorMonth - 1 - 5, 1));
    const smYear = sixMonthsDate.getUTCFullYear();
    const smMonth = String(sixMonthsDate.getUTCMonth() + 1).padStart(2, "0");
    const sixMonthsAgo = new Date(`${smYear}-${smMonth}-01T00:00:00.000+07:00`);
    const sixMonthsAgoMs = sixMonthsAgo.getTime();
    const fromMs = from.getTime();
    const toMs = to.getTime();
    const prevFromMs = prevRange.from.getTime();
    const prevToMs = prevRange.to.getTime();

    // Chỉ tải giao dịch trong cửa sổ cần hiển thị (xu hướng 6 tháng + kỳ trước + kỳ này),
    // phần lịch sử cũ hơn được cộng dồn bằng SQL (sumIncomeExpenseDb / walletStatsDb).
    const windowStart = new Date(Math.min(sixMonthsAgoMs, prevFromMs, fromMs));
    const windowTxQuery = applyWalletScope(
      db.orm.public.Transaction
        .select(...TX_LIST_COLUMNS)
        .where((t) => t.userId.eq(userId))
        .where((t) => t.recordedAt.gte(toInstant(windowStart)))
        .where((t) => t.recordedAt.lte(toInstantVal)),
      walletId
    );

    const [
      investments,
      allDebts,
      autoBudgetResult,
      allGoals,
      realWallets,
      allPriorAndCurrentTxs,
      walletStatsAtOpen,
      walletStatsAtClose,
    ] = await Promise.all([
      db.orm.public.Investment
        .where((t) => t.userId.eq(userId))
        .all(),
      // All active debts (sorted by dueDate) for both top 5 list and health score
      db.orm.public.Debt
        .where((t) => t.userId.eq(userId))
        .where((t) => t.status.neq("PAID"))
        .orderBy((t) => t.dueDate.asc())
        .all(),
      getAutoRolloverBudgets(userId, month, year, walletId),
      db.orm.public.Goal
        .where((t) => t.userId.eq(userId))
        .orderBy((t) => t.deadline.asc())
        .all(),
      getWallets(),
      // Giao dịch trong cửa sổ hiển thị kèm Category và Wallet
      windowTxQuery
        .include("category", (cat) => cat)
        .include("wallet", (w) => w)
        .orderBy((t) => t.recordedAt.asc())
        .all(),
      // Biến động theo ví TRƯỚC kỳ đang xem (số dư đầu kỳ, gồm cả chuyển khoản)
      walletStatsDb(userId, { before: from }),
      // Biến động theo ví đến cuối kỳ (số dư cuối kỳ và dư nợ thẻ tín dụng tại cuối kỳ)
      walletStatsDb(userId, { upTo: to }),
    ]);

    const debts = (allDebts as any[]).slice(0, 5);
    const goals = (allGoals as any[]).slice(0, 4);
    const monthTransactions = (allPriorAndCurrentTxs as any[]).filter((t) => {
      const recMs = toDate(t.recordedAt).getTime();
      return recMs >= fromMs && recMs <= toMs;
    });
    const categoryData = monthTransactions;
    const recentTx = [...monthTransactions].reverse().slice(0, 8);
    const historicalTx = (allPriorAndCurrentTxs as any[]).filter((t) => {
      const recMs = toDate(t.recordedAt).getTime();
      return recMs >= sixMonthsAgoMs && recMs <= toMs;
    });

    const isAllWallets = !walletId || walletId === "ALL";
    // Thu/chi thật: bỏ nợ, đầu tư, tiết kiệm; chuyển khoản chỉ tính khi xem riêng một ví
    const isReal = (t: any) => isRealFlow(t, t.category?.type, { includeTransfers: !isAllWallets });
    let income = 0;
    let expense = 0;
    const spentMap = new Map<string, number>();

    monthTransactions.forEach((t: any) => {
      if (!isReal(t)) return;

      const amt = Number(t.amount);
      if (t.type === "INCOME") {
        income = addMoney(income, amt);
      } else if (t.type === "EXPENSE") {
        expense = addMoney(expense, amt);
        spentMap.set(t.categoryId, addMoney(spentMap.get(t.categoryId) || 0, amt));
      }
    });

    // Tính thu/chi kỳ trước (ví dụ: Tháng 9/2026)
    let prevPeriodIncome = 0;
    let prevPeriodExpense = 0;
    for (const t of allPriorAndCurrentTxs as any[]) {
      const recMs = toDate(t.recordedAt).getTime();
      const amt = Number(t.amount);
      if (recMs >= prevFromMs && recMs <= prevToMs) {
        if (isReal(t)) {
          if (t.type === "INCOME") prevPeriodIncome = addMoney(prevPeriodIncome, amt);
          else if (t.type === "EXPENSE") prevPeriodExpense = addMoney(prevPeriodExpense, amt);
        }
      }
    }

    const prevMonthNet = subMoney(prevPeriodIncome, prevPeriodExpense);

    // Số dư đầu kỳ / cuối kỳ theo phạm vi ví — cùng công thức với /wallets (chỉ BANK + CASH),
    // dư nợ thẻ tín dụng và giao dịch chưa gán ví tách riêng.
    const openingScope = computeWalletScopeBalances(realWallets as any[], walletStatsAtOpen, walletId);
    const closingScope = computeWalletScopeBalances(realWallets as any[], walletStatsAtClose, walletId);
    const openingCumulativeBalance = openingScope.scopeBalance;
    const closingCumulativeBalance = closingScope.scopeBalance;

    const investPnL = investments.reduce((sum: number, inv: any) => {
      if (inv.currentPrice) {
        return sum + (Number(inv.currentPrice) - Number(inv.buyPrice)) * Number(inv.quantity);
      }
      return sum;
    }, 0);

    const totalInvestmentValue = investments.reduce((sum: number, inv: any) => {
      const price = inv.currentPrice ?? inv.buyPrice;
      return sum + Number(price) * Number(inv.quantity);
    }, 0);

    const budgetsWithSpend = autoBudgetResult.budgets;

    // Spending by category for pie chart
    const categorySpendMap = new Map<string, { name: string; color: string; icon: string; value: number }>();
    for (const tx of categoryData as any[]) {
      if (tx.type !== "EXPENSE" || !isReal(tx)) continue;
      const cat = tx.category;
      const key = cat?.id ?? "__none__";
      const existing = categorySpendMap.get(key);
      if (existing) {
        existing.value = addMoney(existing.value, tx.amount);
      } else {
        categorySpendMap.set(key, {
          name: cat?.name ?? "Khác",
          color: cat?.color ?? "#64748b",
          icon: cat?.icon ?? "📦",
          value: Number(tx.amount),
        });
      }
    }
    const spendingByCategory = Array.from(categorySpendMap.values())
      .sort((a, b) => b.value - a.value);

    // 6-month trend (chuẩn hóa theo múi giờ Việt Nam UTC+7)
    const monthlyMap = new Map<string, { month: string; income: number; expense: number }>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(anchorYear, anchorMonth - 1 - i, 1));
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth() + 1;
      const key = `${y}-${String(m).padStart(2, "0")}`;
      const label = `T${m}/${String(y).slice(2)}`;
      monthlyMap.set(key, { month: label, income: 0, expense: 0 });
    }
    for (const tx of historicalTx as any[]) {
      if (!isReal(tx)) continue;
      const { year: y, month: m } = getVNDateParts(tx.recordedAt);
      const key = `${y}-${String(m).padStart(2, "0")}`;
      const entry = monthlyMap.get(key);
      if (!entry) continue;
      if (tx.type === "INCOME") entry.income = addMoney(entry.income, tx.amount);
      else if (tx.type === "EXPENSE") entry.expense = addMoney(entry.expense, tx.amount);
    }
    const cashFlowTrend = Array.from(monthlyMap.values());

    // Tách biệt Nợ phải trả (OWE) và Khoản cho vay phải thu (OWED)
    let totalOutstandingDebt = 0; // Chỉ tính OWE (mình nợ người khác)
    let totalReceivableDebt = 0;  // Chỉ tính OWED (người khác nợ mình)
    for (const d of allDebts as any[]) {
      const remain = Math.max(0, subMoney(d.amount, d.paidAmount));
      if (d.direction === "OWED") {
        totalReceivableDebt = addMoney(totalReceivableDebt, remain);
      } else {
        totalOutstandingDebt = addMoney(totalOutstandingDebt, remain);
      }
    }

    // Tổng tiền các tài khoản BANK + CASH (cuối kỳ, theo phạm vi) — thẻ tín dụng là khoản nợ, không phải tiền đang có
    const totalWalletBalance = closingScope.walletTotal;
    // Dư nợ thẻ tín dụng tính đến cuối kỳ đang xem, tách riêng khỏi tổng tiền ví
    const creditCardDebt = closingScope.creditDebt;
    const scopeKind = closingScope.scopeKind;

    // Tài sản ròng: LUÔN là hiện tại, trên mọi ví — không phụ thuộc bộ lọc ví / tháng
    // (đầu tư và nợ chỉ có giá trị hiện tại; trộn với số dư ví của tháng cũ sẽ ra con số vô nghĩa)
    const walletBalanceNow = (w: any) => Number(w.currentBalance ?? w.balance ?? 0);
    const cashNow = sumMoney((realWallets as any[]).filter((w) => getWalletKind(w) !== "CREDIT").map(walletBalanceNow));
    const cardDebtNow = sumMoney(
      (realWallets as any[]).filter((w) => getWalletKind(w) === "CREDIT").map((w) => getCreditDebt(walletBalanceNow(w)))
    );
    const goalsSaved = sumMoney((allGoals as any[]).map((g) => Number(g.savedAmount)));
    const netWorth = {
      cash: cashNow,
      goals: goalsSaved,
      investments: totalInvestmentValue,
      receivables: totalReceivableDebt,
      cardDebt: cardDebtNow,
      payables: totalOutstandingDebt,
      total: subMoney(
        sumMoney([cashNow, goalsSaved, totalInvestmentValue, totalReceivableDebt]),
        addMoney(cardDebtNow, totalOutstandingDebt)
      ),
    };

    // Chi tiêu bình quân tháng để tính quỹ dự phòng: 3 tháng đủ gần nhất, không dùng tháng đang dở / tổng cả năm
    const recentFullMonths = cashFlowTrend.slice(0, -1).slice(-3).map((m) => m.expense).filter((v) => v > 0);
    const monthlyExpenseAvg =
      month === "ALL"
        ? expense / Math.max(1, new Set(monthTransactions.map((t: any) => getVNDateParts(t.recordedAt).month)).size)
        : recentFullMonths.length > 0
          ? sumMoney(recentFullMonths) / recentFullMonths.length
          : expense;

    // Budget health for score
    const budgetHealth = budgetsWithSpend.map((b: any) => ({
      spent: b.spent,
      limitAmount: b.limitAmount,
    }));

    // Cùng quy tắc thu/chi thật với thẻ KPI để tổng biểu đồ ngày khớp nhau
    const plainMonthTransactions = monthTransactions
      .filter(isReal)
      .map((t: any) => ({
      id: t.id,
      amount: Number(t.amount),
      type: t.type,
      recordedAt: toDate(t.recordedAt).toISOString(),
    }));

    const plainRecentTx = recentTx.map((t: any) => ({
      ...t,
      amount: Number(t.amount),
      recordedAt: toDate(t.recordedAt).toISOString(),
      createdAt: toDate(t.createdAt).toISOString(),
    }));

    const plainDebts = debts.map((d: any) => ({
      ...d,
      amount: Number(d.amount),
      paidAmount: Number(d.paidAmount),
      dueDate: d.dueDate ? toDate(d.dueDate).toISOString() : null,
      createdAt: toDate(d.createdAt).toISOString(),
    }));

    const plainGoals = goals.map((g: any) => ({
      ...g,
      targetAmount: Number(g.targetAmount),
      savedAmount: Number(g.savedAmount),
      deadline: g.deadline ? toDate(g.deadline).toISOString() : null,
      createdAt: toDate(g.createdAt).toISOString(),
    }));

    const wallets = realWallets;

    return {
      income,
      expense,
      prevMonthNet,
      openingCumulativeBalance,
      closingCumulativeBalance,
      scopeKind,
      investPnL,
      debts: serializeData(plainDebts),
      budgetsWithSpend: serializeData(budgetsWithSpend),
      goals: serializeData(plainGoals),
      recentTx: serializeData(plainRecentTx),
      monthTransactions: serializeData(plainMonthTransactions),
      wallets,
      spendingByCategory,
      cashFlowTrend,
      totalOutstandingDebt,
      totalWalletBalance,
      creditCardDebt,
      budgetHealth,
      netWorth,
      monthlyExpenseAvg,
    };
  } catch (error) {
    // Rethrow so (app)/error.tsx shows a retry state instead of misleading all-zero figures.
    console.error("Failed to load dashboard data:", error);
    throw error;
  }
}

interface DashboardPageProps {
  searchParams: Promise<{
    month?: string;
    year?: string;
    wallet?: string;
  }>;
}

export const metadata = { title: pageTitle("/dashboard") };

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const session = await auth();
  if (!session?.user?.id) return null;

  const resolvedSearchParams = (await searchParams) || {};
  const filterDate = getFilterDateRange(resolvedSearchParams.month, resolvedSearchParams.year);
  const cookieStore = await cookies();
  const savedCookieWallet = cookieStore.get("ownwallet_selected_wallet")?.value;
  const selectedWalletId = resolvedSearchParams.wallet || savedCookieWallet || "ALL";

  // Khoản lặp lại (tự phát hiện từ lịch sử) — chạy song song, lỗi thì bỏ qua
  const recurringPromise = loadRecurringPatterns(session.user.id).catch((err) => {
    console.error("Failed to detect recurring transactions:", err);
    return [];
  });

  const {
    income,
    expense,
    openingCumulativeBalance,
    closingCumulativeBalance,
    scopeKind,
    investPnL,
    debts,
    budgetsWithSpend,
    goals,
    recentTx,
    monthTransactions,
    wallets,
    spendingByCategory,
    cashFlowTrend,
    totalOutstandingDebt,
    totalWalletBalance,
    creditCardDebt,
    budgetHealth,
    netWorth,
    monthlyExpenseAvg,
  } = await getDashboardData(
    session.user.id,
    filterDate.from,
    filterDate.to,
    filterDate.month,
    filterDate.year,
    selectedWalletId
  );
  // Biến động số dư trong kỳ = cuối kỳ − đầu kỳ (gồm chuyển khoản giữa ví và chi tiêu bằng thẻ không làm giảm tiền ví)
  const balanceChange = subMoney(closingCumulativeBalance, openingCumulativeBalance);
  const balanceLabel =
    scopeKind === "CREDIT" ? "Số dư thẻ" : scopeKind === "UNASSIGNED" ? "Chưa gán ví" : "Số dư tài khoản";
  // Dư nợ thẻ hiển thị riêng (không gộp vào số dư ví); khi đang lọc 1 thẻ thì số dư thẻ đã là con số chính
  const creditDebtNote =
    creditCardDebt > 0 && scopeKind !== "CREDIT" ? ` · Dư nợ thẻ: ${formatCurrencyCompact(creditCardDebt)}` : "";

  const upcomingRecurringItems = upcomingRecurring(await recurringPromise).slice(0, 4);

  // Gói đăng ký sắp đến hạn trả (lỗi → null, banner ẩn)
  const upcomingSubscriptions = await getUpcomingSubscriptionsForDashboard();

  // Thẻ tín dụng sắp đến hạn / quá hạn thanh toán (theo thời điểm hiện tại)
  const dueCards = (wallets as any[])
    .filter((w) => ["DUE_SOON", "OVERDUE"].includes(w.credit?.statement?.status))
    .sort((a, b) => a.credit.statement.daysUntilDue - b.credit.statement.daysUntilDue);

  const monthLabel = filterDate.label;
  const currShortLabel =
    typeof filterDate.month === "number"
      ? `T${filterDate.month}`
      : `Năm ${filterDate.year}`;

  const activeWallet =
    selectedWalletId === "ALL"
      ? null
      : selectedWalletId === "UNASSIGNED"
      ? { id: "UNASSIGNED", name: "Chưa gán tài khoản", accountNumber: "" }
      : wallets.find((w: any) => w.id === selectedWalletId) || null;

  const kpiCards = [
    {
      label: "Thu nhập",
      value: income,
      color: "text-emerald-700",
      iconColor: "text-emerald-600",
      bgIcon: "bg-emerald-100/80",
      bgCard: "bg-emerald-50/60 border-emerald-200/80",
      icon: TrendingUp,
      prefix: "+",
      desc: `${filterDate.label} · không gồm nợ, đầu tư, tiết kiệm`,
    },
    {
      label: "Chi tiêu",
      value: expense,
      color: "text-rose-700",
      iconColor: "text-rose-600",
      bgIcon: "bg-rose-100/80",
      bgCard: "bg-rose-50/60 border-rose-200/80",
      icon: TrendingDown,
      prefix: "-",
      desc: `${filterDate.label} · không gồm nợ, đầu tư, tiết kiệm`,
    },
    {
      label: `${balanceLabel} (${currShortLabel})`,
      value: closingCumulativeBalance,
      color: closingCumulativeBalance >= 0 ? "text-amber-700" : "text-rose-700",
      iconColor: closingCumulativeBalance >= 0 ? "text-amber-600" : "text-rose-600",
      bgIcon: closingCumulativeBalance >= 0 ? "bg-amber-100/80" : "bg-rose-100/80",
      bgCard: closingCumulativeBalance >= 0 ? "bg-amber-50/60 border-amber-200/80" : "bg-rose-50/60 border-rose-200/80",
      icon: Wallet,
      prefix: closingCumulativeBalance >= 0 ? "+" : "-",
      desc: `Đầu kỳ: ${openingCumulativeBalance >= 0 ? "+" : "-"}${formatCurrencyCompact(Math.abs(openingCumulativeBalance))} · Trong kỳ: ${balanceChange >= 0 ? "+" : "-"}${formatCurrencyCompact(Math.abs(balanceChange))}${creditDebtNote}`,
    },
    {
      label: "Lợi nhuận ĐT",
      value: investPnL,
      color: investPnL >= 0 ? "text-blue-700" : "text-rose-700",
      iconColor: investPnL >= 0 ? "text-blue-600" : "text-rose-600",
      bgIcon: investPnL >= 0 ? "bg-blue-100/80" : "bg-rose-100/80",
      bgCard: investPnL >= 0 ? "bg-blue-50/60 border-blue-200/80" : "bg-rose-50/60 border-rose-200/80",
      icon: ArrowUpRight,
      prefix: investPnL >= 0 ? "+" : "-",
      desc: "Lợi nhuận danh mục",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page header */}
      <PageHeader
        icon={TrendingUp}
        title={pageTitle("/dashboard")}
        subtitle={monthLabel}
      />

      {/* Active Account Filter Badge */}
      {activeWallet && (
        <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-orange-50/90 border border-orange-200/80 animate-scale-in">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 rounded-lg bg-orange-100 border border-orange-200 text-orange-700 flex items-center justify-center shrink-0 text-sm font-bold shadow-2xs">
              {getWalletKind(activeWallet) === "CASH" ? "💵" : getWalletKind(activeWallet) === "CREDIT" ? "💳" : "🏦"}
            </div>
            <p className="text-sm font-semibold text-slate-900 truncate">
              Đang lọc:{" "}
              <span className="font-bold text-orange-700">{activeWallet.name}</span>
              {activeWallet.accountNumber && activeWallet.bankName !== "CASH" && (
                <span className="text-slate-600 font-normal ml-1.5 hidden sm:inline">(STK: {maskAccountNumber(activeWallet.accountNumber)})</span>
              )}
            </p>
          </div>
          <Link
            href={`/dashboard?${(() => {
              const p = new URLSearchParams();
              p.set("wallet", "ALL");
              if (resolvedSearchParams.month) p.set("month", resolvedSearchParams.month);
              if (resolvedSearchParams.year) p.set("year", resolvedSearchParams.year);
              return p.toString();
            })()}`}
            className="text-xs sm:text-sm font-semibold text-orange-700 hover:text-orange-950 bg-white px-3 py-1.5 rounded-lg border border-orange-200/90 shrink-0 shadow-2xs hover:bg-orange-50 transition-colors"
          >
            Xem tất cả
          </Link>
        </div>
      )}

      {/* Nhắc hạn trả gói đăng ký */}
      {upcomingSubscriptions && <UpcomingSubscriptionsBanner data={upcomingSubscriptions} />}

      {/* Cảnh báo hạn thanh toán thẻ tín dụng */}
      {dueCards.length > 0 && (
        <div className="space-y-2">
          {dueCards.map((w: any) => {
            const s = w.credit.statement;
            const overdue = s.status === "OVERDUE";
            return (
              <Link
                key={w.id}
                href="/wallets"
                className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                  overdue
                    ? "bg-rose-50/90 border-rose-200 hover:bg-rose-100/80"
                    : "bg-amber-50/90 border-amber-200 hover:bg-amber-100/80"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      overdue ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700"
                    }`}
                  >
                    <CreditCard size={16} />
                  </div>
                  <p className={`text-sm min-w-0 ${overdue ? "text-rose-900" : "text-amber-900"}`}>
                    <span className="font-bold">{w.name}</span>{" "}
                    {overdue
                      ? `đã quá hạn thanh toán ${Math.abs(s.daysUntilDue)} ngày`
                      : s.daysUntilDue === 0
                      ? "đến hạn thanh toán hôm nay"
                      : `đến hạn thanh toán sau ${s.daysUntilDue} ngày`}
                    <span className="hidden sm:inline"> · còn phải trả </span>
                    <span className="sm:hidden"> · </span>
                    <span className="font-bold">{formatCurrency(s.remainingDue)}</span>
                  </p>
                </div>
                <span className={`text-xs font-semibold shrink-0 ${overdue ? "text-rose-700" : "text-amber-700"}`}>
                  Thanh toán →
                </span>
              </Link>
            );
          })}
        </div>
      )}

      {/* Khoản lặp lại sắp đến hạn (tự phát hiện, không cần AI) */}
      {upcomingRecurringItems.length > 0 && (
        <Link
          href="/income"
          className="flex items-start sm:items-center justify-between gap-3 p-3 rounded-xl border bg-sky-50/90 border-sky-200 hover:bg-sky-100/80 transition-colors"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 bg-sky-100 text-sky-700">
              <Repeat size={16} />
            </div>
            <div className="text-sm text-sky-900 min-w-0">
              <span className="font-bold">Sắp đến hạn:</span>{" "}
              {upcomingRecurringItems.map((p, i) => {
                const d = daysUntil(p.nextExpectedDate);
                const when = d < 0 ? `quá ${-d} ngày` : d === 0 ? "hôm nay" : d === 1 ? "ngày mai" : `${d} ngày nữa`;
                return (
                  <span key={p.key}>
                    {i > 0 && " · "}
                    {p.label} {p.type === "INCOME" ? "+" : "−"}
                    {formatCurrencyCompact(p.typicalAmount)} ({when})
                  </span>
                );
              })}
            </div>
          </div>
          <span className="text-xs font-semibold shrink-0 text-sky-700">Xem →</span>
        </Link>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
        {kpiCards.map((card, i) => (
          <div
            key={card.label}
            className={`min-w-0 overflow-hidden rounded-2xl p-4 sm:p-5 border shadow-xs transition-all hover:shadow-md hover:-translate-y-0.5 animate-fade-in ${card.bgCard}`}
            style={{ animationDelay: `${i * 50}ms` }}
          >
            {/* Icon & Label */}
            <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
              <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl ${card.bgIcon} flex items-center justify-center shrink-0 ${card.iconColor} shadow-2xs`}>
                <card.icon size={18} />
              </div>
              <span className={`min-w-0 text-right text-xs font-bold uppercase tracking-wider ${card.color}`}>
                {card.label}
              </span>
            </div>

            {/* Value & Single Crisp Context Line */}
            <div className="space-y-1.5">
              <p
                className={`text-2xl sm:text-3xl font-black tabular-nums tracking-tight min-w-0 ${card.color}`}
                title={`${card.prefix}${formatCurrency(Math.abs(card.value))}`}
              >
                <FitAmount>{card.prefix}{formatCurrencyCompact(Math.abs(card.value))}</FitAmount>
              </p>
              <p className="text-xs sm:text-sm text-slate-600 font-medium break-words" title={card.desc}>
                {card.desc}
              </p>
            </div>
          </div>
        ))}
      </div>

      {/* Daily cash flow chart */}
      <Card className="p-5 border-border bg-card shadow-xs overflow-visible min-w-0">
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3">
          <div>
            <h2 className="text-base font-bold text-foreground">Biểu đồ Thu / Chi theo ngày</h2>
            <p className="text-xs text-muted-foreground mt-0.5">{monthLabel}</p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium">
              <div className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
              <span>Thu nhập</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-600 font-medium">
              <div className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              <span>Chi tiêu</span>
            </div>
          </div>
        </div>
        <DashboardChart transactions={monthTransactions} />
      </Card>

      {/* Financial Health + Spending Breakdown (side by side) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Financial Health Score */}
        <Card className="p-5 border-border bg-card shadow-xs overflow-visible min-w-0">
          <div className="flex justify-between items-center gap-2 pb-3 border-b border-border">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-foreground">🏥 Sức khỏe Tài chính</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Chỉ số tổng thể · {monthLabel}</p>
            </div>
            <Link href="/reports" className="text-xs font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
              Báo cáo chi tiết →
            </Link>
          </div>
          <FinancialHealthScore
            income={income}
            expense={expense}
            totalDebt={addMoney(totalOutstandingDebt, creditCardDebt)}
            totalWalletBalance={totalWalletBalance}
            netWorth={netWorth}
            budgets={budgetHealth}
            monthlyExpenseAvg={monthlyExpenseAvg}
          />
        </Card>

        {/* Spending pie + trend */}
        <div className="flex flex-col gap-5 min-w-0">
          {/* Spending pie chart */}
          <Card className="p-5 border-border bg-card shadow-xs flex-1 overflow-visible min-w-0">
            <div className="flex justify-between items-center gap-2 pb-3 border-b border-border">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-foreground">🎯 Chi tiêu theo danh mục</h2>
                <p className="text-xs text-muted-foreground mt-0.5">{monthLabel}</p>
              </div>
              <Link href="/transactions" className="text-xs font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
                Xem →
              </Link>
            </div>
            <SpendingPieChart data={spendingByCategory} totalExpense={expense} />
          </Card>
        </div>
      </div>

      {/* 2-col responsive grid: actionable items (recent tx, budgets, debts) before long-range trend */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recent Transactions */}
        <div className="lg:col-span-7 xl:col-span-8 min-w-0 card bg-card border-border shadow-xs p-5">
          <div className="flex justify-between items-center gap-2 mb-4 pb-3 border-b border-border">
            <h2 className="text-base font-bold text-foreground">Giao dịch gần nhất</h2>
            <Link href="/transactions" className="text-xs font-semibold text-orange-600 flex items-center gap-1 hover:underline shrink-0 whitespace-nowrap">
              Xem tất cả <ArrowUpRight size={14} />
            </Link>
          </div>

          {recentTx.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <div className="text-3xl mb-2">💳</div>
              <p className="text-sm font-medium">Chưa có giao dịch nào trong {filterDate.label.toLowerCase()}</p>
              <Link href="/transactions/new" className="text-xs font-semibold text-orange-600 mt-2 inline-block hover:underline">
                + Thêm giao dịch ngay
              </Link>
            </div>
          ) : (
            <div className="divide-y divide-border">
              {recentTx.map((tx: any) => {
                const hasCustomNote = Boolean(tx.note || tx.description);
                const displayTitle = hasCustomNote ? (tx.note || tx.description) : (tx.category?.name || "Giao dịch");

                return (
                  <div
                    key={tx.id}
                    className="flex items-center gap-3.5 py-3 hover:bg-slate-50/80 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    {/* Icon */}
                    <div
                      className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl flex items-center justify-center text-lg sm:text-xl shrink-0 border border-slate-200/80"
                      style={{ backgroundColor: `${tx.category?.color || "#ea580c"}15` }}
                    >
                      {tx.category?.icon ?? "💳"}
                    </div>

                    {/* Details */}
                    <div className="flex-1 min-w-0">
                      <p className="text-sm sm:text-base font-semibold text-foreground truncate">
                        {displayTitle}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600 mt-0.5 flex items-center gap-1.5 flex-wrap">
                        {hasCustomNote && tx.category?.name && (
                          <>
                            <span className="font-medium text-slate-700">{tx.category.name}</span>
                            <span>·</span>
                          </>
                        )}
                        {tx.wallet && (
                          <span className="font-semibold text-orange-700 bg-orange-100/80 px-2 py-0.5 rounded-md border border-orange-200/80 text-xs">
                            {tx.wallet.name}
                          </span>
                        )}
                        {tx.wallet && <span>·</span>}
                        <span className="tabular-nums text-slate-500">{formatDateTime(tx.recordedAt)}</span>
                      </p>
                    </div>

                    {/* Amount */}
                    <div className="flex items-center gap-2 shrink-0 pl-2">
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                          tx.type === "INCOME" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
                        }`}
                      >
                        {tx.type === "INCOME" ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                      </div>
                      <span
                        className={`text-sm sm:text-base font-bold tabular-nums ${
                          tx.type === "INCOME" ? "text-emerald-700" : "text-rose-700"
                        }`}
                      >
                        {tx.type === "INCOME" ? "+" : "-"}{formatCurrencyCompact(Number(tx.amount))}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right sidebar widgets */}
        <div className="lg:col-span-5 xl:col-span-4 min-w-0 flex flex-col gap-4">
          {/* Wallets & Accounts */}
          <div className="card bg-card border-border shadow-xs p-5">
            <div className="flex justify-between items-center gap-2 mb-4 pb-2 border-b border-border">
              <h2 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2 min-w-0">
                <span>💳</span> Tài khoản ({wallets.length})
              </h2>
              <Link href="/wallets" className="text-xs sm:text-sm font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
                Quản lý →
              </Link>
            </div>

            {wallets.length === 0 ? (
              <div className="text-center py-4 space-y-1">
                <p className="text-sm text-muted-foreground">Chưa có tài khoản nào</p>
                <Link href="/wallets" className="text-xs font-semibold text-orange-600 hover:underline">
                  + Tạo ví đầu tiên
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {wallets.map((w: any) => {
                  const walletColor = w.color || "#475569";
                  const bankInitials = (w.bankName && w.bankName !== "CASH" ? w.bankName : "")
                    .replace(/[^A-Za-z0-9]/g, "")
                    .slice(0, 3)
                    .toUpperCase();

                  return (
                    <Link
                      key={w.id}
                      href={`/transactions?wallet=${w.id}`}
                      className={`flex justify-between items-center gap-2 p-3 rounded-xl border transition-all group ${
                        selectedWalletId === w.id
                          ? "bg-orange-50/80 border-orange-300 ring-1 ring-orange-300 shadow-2xs"
                          : "bg-slate-50 hover:bg-slate-100/80 border-slate-200/70"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 shadow-2xs font-extrabold text-xs border"
                          style={{ backgroundColor: `${walletColor}1a`, color: walletColor, borderColor: `${walletColor}40` }}
                        >
                          {bankInitials || <Wallet size={16} />}
                        </div>
                        <div className="min-w-0">
                          <span className="text-sm font-bold text-foreground truncate block group-hover:text-primary transition-colors">
                            {w.name}
                          </span>
                          <span className="text-xs text-muted-foreground truncate block">
                            {w.credit
                              ? `Thẻ tín dụng · `
                              : w.accountNumber
                              ? `STK: ${maskAccountNumber(w.accountNumber)} · `
                              : ""}
                            {w.txCount ?? 0} giao dịch
                          </span>
                        </div>
                      </div>
                      {w.credit ? (
                        <span className="text-sm font-extrabold text-rose-600 tabular-nums shrink-0" title="Dư nợ thẻ">
                          -{formatCurrencyCompact(w.credit.creditDebt)}
                        </span>
                      ) : (
                        <span className="text-sm font-extrabold text-foreground tabular-nums shrink-0">
                          {formatCurrencyCompact(w.currentBalance ?? w.balance)}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Budget */}
          <div className="card bg-card border-border shadow-xs p-5">
            <div className="flex justify-between items-center gap-2 mb-4 pb-2 border-b border-border">
              <h2 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2 min-w-0">
                <span>💼</span> {filterDate.month === "ALL" ? `Ngân sách năm ${filterDate.year}` : `Ngân sách ${filterDate.label.toLowerCase()}`}
              </h2>
              <Link href="/budget" className="text-xs sm:text-sm font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
                Quản lý →
              </Link>
            </div>

            {budgetsWithSpend.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">Chưa thiết lập ngân sách</p>
            ) : (
              <div className="space-y-3.5">
                {budgetsWithSpend.slice(0, 4).map((b: any) => {
                  const pct = percentOf(b.spent, Number(b.limitAmount));
                  const isWarn = pct >= BUDGET_WARNING_THRESHOLD * 100;
                  const barColor = pct >= 100 ? "bg-rose-500" : isWarn ? "bg-amber-500" : "bg-emerald-500";
                  const textColor = pct >= 100 ? "text-rose-700" : isWarn ? "text-amber-700" : "text-emerald-700";

                  return (
                    <div key={b.id} className="space-y-1.5">
                      <div className="flex justify-between items-center gap-2 text-xs sm:text-sm">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="shrink-0">{b.category?.icon ?? "📦"}</span>
                          <span className="font-semibold text-foreground truncate">{b.category?.name}</span>
                          {isWarn && <AlertTriangle size={14} className="text-amber-500 shrink-0" />}
                        </div>
                        <span className={`font-bold tabular-nums shrink-0 ${textColor}`}>{formatMetric(pct)}%</span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/60">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                          style={{ width: `${Math.min(pct, 100)}%` }}
                        />
                      </div>
                      <div className="flex justify-between gap-2 text-xs text-slate-600 font-medium tabular-nums">
                        <span>{formatCurrencyCompact(b.spent)}</span>
                        <span>{formatCurrencyCompact(Number(b.limitAmount))}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Goals */}
          <div className="card bg-card border-border shadow-xs p-5">
            <div className="flex justify-between items-center gap-2 mb-4 pb-2 border-b border-border">
              <h2 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2 min-w-0">
                <span>🎯</span> Mục tiêu tiết kiệm
              </h2>
              <Link href="/goals" className="text-xs sm:text-sm font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
                Xem →
              </Link>
            </div>

            {goals.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-4">Chưa có mục tiêu nào</p>
            ) : (
              <div className="space-y-3">
                {goals.map((g: any) => {
                  const pct = calcPercent(Number(g.savedAmount), Number(g.targetAmount));
                  return (
                    <div key={g.id} className="space-y-1">
                      <div className="flex justify-between items-center gap-2 text-xs sm:text-sm">
                        <span className="font-semibold text-foreground truncate min-w-0">{g.name}</span>
                        <span className="font-bold text-purple-700 tabular-nums shrink-0">{formatMetric(pct)}%</span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/60">
                        <div
                          className="h-full bg-purple-600 rounded-full transition-all duration-500"
                          style={{ width: `${Math.min(pct, 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Debts */}
          {debts.length > 0 && (
            <div className="card bg-card border-border shadow-xs p-5">
              <div className="flex justify-between items-center gap-2 mb-3 pb-2 border-b border-border">
                <h2 className="text-sm sm:text-base font-bold text-foreground flex items-center gap-2 min-w-0">
                  <span>🤝</span> Sổ nợ cần chú ý
                </h2>
                <Link href="/debts" className="text-xs sm:text-sm font-semibold text-orange-600 hover:underline shrink-0 whitespace-nowrap">
                  Xem →
                </Link>
              </div>

              <div className="space-y-2.5">
                {debts.map((d: any) => {
                  const remaining = Number(d.amount) - Number(d.paidAmount);
                  const isOverdue = d.dueDate && toDate(d.dueDate) < new Date();
                  return (
                    <div key={d.id} className="flex justify-between items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-foreground truncate">{d.person}</p>
                        <p className={`text-xs font-medium ${isOverdue ? "text-rose-600 font-bold" : "text-slate-600"}`}>
                          {d.direction === "OWE" ? "Tôi nợ" : "Được nợ"}{isOverdue ? " · Quá hạn" : ""}
                        </p>
                      </div>
                      <span className={`text-sm font-bold tabular-nums shrink-0 ${d.direction === "OWE" ? "text-rose-700" : "text-emerald-700"}`}>
                        {formatCurrencyCompact(remaining)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Cash flow trend (6 months) */}
      <Card className="p-5 border-border bg-card shadow-xs overflow-visible min-w-0">
        <div className="flex justify-between items-center pb-3 border-b border-border">
          <div>
            <h2 className="text-base font-bold text-foreground">📈 Xu hướng dòng tiền</h2>
            <p className="text-xs text-muted-foreground mt-0.5">6 tháng gần nhất</p>
          </div>
        </div>
        <CashFlowTrendChart data={cashFlowTrend} />
      </Card>
    </div>
  );
}
