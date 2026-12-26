import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { TX_LIST_COLUMNS, applyWalletScope, walletStatsDb, computeWalletScopeBalances } from "@/lib/tx-aggregates";
import { toCents, fromCents } from "@/lib/money";
import { redirect } from "next/navigation";
import { NetWorthChart } from "@/components/dashboard/NetWorthChart";
import { getNetWorthHistory } from "@/lib/net-worth-db";
import { ReportClient } from "./report-client";
import { getWallets } from "@/actions/wallets";
import { toInstant, toDate, getFilterDateRange, getVNDateParts } from "@/lib/utils";
import { isRealFlow } from "@/lib/finance";
import { aggregateTagSpending } from "@/lib/constants";

interface ReportsPageProps {
  searchParams: Promise<{
    month?: string;
    year?: string;
    wallet?: string;
  }>;
}

export const metadata = { title: pageTitle("/reports") };

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const resolvedSearchParams = (await searchParams) || {};
  const filterDate = getFilterDateRange(resolvedSearchParams.month, resolvedSearchParams.year);
  const cookieStore = await cookies();
  const savedCookieWallet = cookieStore.get("ownwallet_selected_wallet")?.value;
  const walletId = resolvedSearchParams.wallet || savedCookieWallet || "ALL";
  const isYearly = filterDate.month === "ALL";

  const startCurrent = filterDate.from;
  const endCurrent = filterDate.to;

  const prevRange = isYearly
    ? getFilterDateRange("ALL", filterDate.year - 1)
    : getFilterDateRange(
        (filterDate.month as number) === 1 ? 12 : (filterDate.month as number) - 1,
        (filterDate.month as number) === 1 ? filterDate.year - 1 : filterDate.year
      );
  const startPrevious = prevRange.from;
  const endPrevious = prevRange.to;

  const endCurrentInstant = toInstant(endCurrent);

  // Chỉ tải giao dịch trong cửa sổ hiển thị: kỳ trước + kỳ này (+ 6 tháng xu hướng khi xem theo tháng).
  // Lũy kế trước kỳ được cộng bằng SQL thay vì tải toàn bộ lịch sử.
  const trendStart = isYearly
    ? startPrevious
    : getFilterDateRange(
        new Date(Date.UTC(filterDate.year, (filterDate.month as number) - 1 - 5, 1)).getUTCMonth() + 1,
        new Date(Date.UTC(filterDate.year, (filterDate.month as number) - 1 - 5, 1)).getUTCFullYear()
      ).from;
  const windowStart = new Date(Math.min(trendStart.getTime(), startPrevious.getTime(), startCurrent.getTime()));
  const txQuery = applyWalletScope(
    db.orm.public.Transaction
      .select(...TX_LIST_COLUMNS)
      .where((t) => t.userId.eq(userId))
      .where((t) => t.recordedAt.gte(toInstant(windowStart)))
      .where((t) => t.recordedAt.lte(endCurrentInstant)),
    walletId
  );
  const [categories, txs, wallets, statsAtOpen, statsAtClose, netWorthHistory] = await Promise.all([
    db.orm.public.Category
      .where((c) => c.userId.eq(userId))
      .all(),
    txQuery.all(),
    getWallets(),
    // Số dư theo ví đầu kỳ / cuối kỳ (cùng công thức với /wallets)
    walletStatsDb(userId, { before: startCurrent }),
    walletStatsDb(userId, { upTo: endCurrent }),
    getNetWorthHistory(userId),
  ]);

  // Mọi phép cộng dồn tính bằng xu (số nguyên) để không lệch do dấu phẩy động
  let currentIncomeC = 0;
  let currentExpenseC = 0;
  let lastIncomeC = 0;
  let lastExpenseC = 0;

  const categorySpentMap = new Map<string, number>(); // xu

  // Trend map (xu)
  const monthlyMap: Record<string, { month: string; period: string; income: number; expense: number }> = {};
  if (isYearly) {
    for (let i = 1; i <= 12; i++) {
      const label = `T${i}`;
      monthlyMap[label] = { month: label, period: `month=${i}&year=${filterDate.year}`, income: 0, expense: 0 };
    }
  } else {
    const m = filterDate.month as number;
    const yr = filterDate.year;
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(yr, m - 1 - i, 1));
      const label = `T${d.getUTCMonth() + 1}/${d.getUTCFullYear().toString().slice(-2)}`;
      monthlyMap[label] = {
        month: label,
        period: `month=${d.getUTCMonth() + 1}&year=${d.getUTCFullYear()}`,
        income: 0,
        expense: 0,
      };
    }
  }

  const startCurrentMs = startCurrent.getTime();
  const endCurrentMs = endCurrent.getTime();
  const startPrevMs = startPrevious.getTime();
  const endPrevMs = endPrevious.getTime();

  const isAllWallets = !walletId || walletId === "ALL";
  const catMap = new Map(categories.map((c: any) => [c.id, c]));
  // Thu/chi thật (cùng quy tắc với Dashboard): bỏ nợ, đầu tư, tiết kiệm; chuyển khoản chỉ tính khi xem riêng một ví
  const isReal = (tx: any) => isRealFlow(tx, catMap.get(tx.categoryId)?.type, { includeTransfers: !isAllWallets });

  txs.forEach((tx: any) => {
    if (!isReal(tx)) return;

    const recDate = toDate(tx.recordedAt);
    const recMs = recDate.getTime();
    const { year: txY, month: txM } = getVNDateParts(tx.recordedAt);
    const amt = toCents(tx.amount);
    const isIncome = tx.type === "INCOME";

    // Current Period
    if (recMs >= startCurrentMs && recMs <= endCurrentMs) {
      if (isIncome) currentIncomeC += amt;
      else {
        currentExpenseC += amt;
        categorySpentMap.set(tx.categoryId, (categorySpentMap.get(tx.categoryId) || 0) + amt);
      }

      if (isYearly) {
        const mLabel = `T${txM}`;
        if (monthlyMap[mLabel]) {
          if (isIncome) monthlyMap[mLabel].income += amt;
          else monthlyMap[mLabel].expense += amt;
        }
      }
    }

    // Previous Period
    if (recMs >= startPrevMs && recMs <= endPrevMs) {
      if (isIncome) lastIncomeC += amt;
      else lastExpenseC += amt;
    }

    // Trend for monthly view
    if (!isYearly) {
      const label = `T${txM}/${txY.toString().slice(-2)}`;
      if (monthlyMap[label]) {
        if (isIncome) monthlyMap[label].income += amt;
        else monthlyMap[label].expense += amt;
      }
    }
  });

  const currentIncome = fromCents(currentIncomeC);
  const currentExpense = fromCents(currentExpenseC);
  const lastIncome = fromCents(lastIncomeC);
  const lastExpense = fromCents(lastExpenseC);

  // Số dư đầu/cuối kỳ: chỉ tài khoản BANK + CASH khi xem tất cả; thẻ tín dụng và giao dịch chưa gán ví tách riêng
  const openingScope = computeWalletScopeBalances(wallets as any[], statsAtOpen, walletId);
  const closingScope = computeWalletScopeBalances(wallets as any[], statsAtClose, walletId);
  const openingCumulativeBalance = openingScope.scopeBalance;
  const closingCumulativeBalance = closingScope.scopeBalance;

  const categorySpending = Array.from(categorySpentMap.entries())
    .map(([catId, total]) => {
      const cat = catMap.get(catId);
      return {
        id: catId,
        name: cat?.name || "Khác",
        value: fromCents(total),
        color: cat?.color || "#ea580c",
        icon: cat?.icon || "📁",
      };
    })
    .sort((a, b) => b.value - a.value);

  const monthlyTrend = Object.values(monthlyMap).map((m) => ({
    ...m,
    income: fromCents(m.income),
    expense: fromCents(m.expense),
  }));

  // Tổng hợp chi tiêu theo Tag chi tiết trong kỳ
  const currentPeriodExpenses = txs
    .filter((tx: any) => {
      if (tx.type !== "EXPENSE" || !isReal(tx)) return false;
      const recMs = toDate(tx.recordedAt).getTime();
      return recMs >= startCurrentMs && recMs <= endCurrentMs;
    })
    .map((tx: any) => {
      const cat = catMap.get(tx.categoryId);
      return {
        ...tx,
        category: cat ? { name: cat.name, color: cat.color } : null,
      };
    });

  const tagSpending = aggregateTagSpending(currentPeriodExpenses, currentExpense);

  return (
    <div className="space-y-6">
      <ReportClient
        // Đổi kỳ / ví → tạo mới, bỏ nhận định AI của kỳ cũ
        key={`${filterDate.month}-${filterDate.year}-${walletId}`}
        walletId={walletId}
        currentMonthName={filterDate.label}
        currentMonthIncome={currentIncome}
        currentMonthExpense={currentExpense}
        lastMonthIncome={lastIncome}
        lastMonthExpense={lastExpense}
        openingCumulativeBalance={openingCumulativeBalance}
        closingCumulativeBalance={closingCumulativeBalance}
        creditCardDebt={closingScope.scopeKind === "CREDIT" ? 0 : closingScope.creditDebt}
        balanceScopeKind={closingScope.scopeKind}
        categorySpending={categorySpending}
        tagSpending={tagSpending}
        monthlyTrend={monthlyTrend}
        currentMonth={filterDate.month}
        currentYear={filterDate.year}
        isYearly={isYearly}
      />
      <NetWorthChart points={netWorthHistory} />
    </div>
  );
}
