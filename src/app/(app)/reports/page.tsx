import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { applyWalletScope, sumIncomeExpenseDb } from "@/lib/tx-aggregates";
import { redirect } from "next/navigation";
import { ReportClient } from "./report-client";
import { getWallets } from "@/actions/wallets";
import { toInstant, toDate, getFilterDateRange, getVNDateParts } from "@/lib/utils";
import { isTransfer } from "@/lib/finance";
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

  try {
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
        .where((t) => t.userId.eq(userId))
        .where((t) => t.recordedAt.gte(toInstant(windowStart)))
        .where((t) => t.recordedAt.lte(endCurrentInstant)),
      walletId
    );
    const isAllWalletsScope = !walletId || walletId === "ALL";

    const [categories, txs, wallets, priorTotals] = await Promise.all([
      db.orm.public.Category
        .where((c) => c.userId.eq(userId))
        .all(),
      txQuery.all(),
      getWallets(),
      // Khi xem tất cả ví, chuyển khoản nội bộ không tính (giống vòng lặp bên dưới)
      sumIncomeExpenseDb(userId, { before: startCurrent, walletId, excludeTransfers: isAllWalletsScope }),
    ]);

    let currentIncome = 0;
    let currentExpense = 0;
    let lastIncome = 0;
    let lastExpense = 0;
    let allPriorIncome = 0;
    let allPriorExpense = 0;

    const categorySpentMap = new Map<string, number>();

    // Trend map
    const monthlyMap: Record<string, { month: string; income: number; expense: number }> = {};
    if (isYearly) {
      for (let i = 1; i <= 12; i++) {
        const label = `T${i}`;
        monthlyMap[label] = { month: label, income: 0, expense: 0 };
      }
    } else {
      const m = filterDate.month as number;
      const yr = filterDate.year;
      for (let i = 5; i >= 0; i--) {
        const d = new Date(Date.UTC(yr, m - 1 - i, 1));
        const label = `T${d.getUTCMonth() + 1}/${d.getUTCFullYear().toString().slice(-2)}`;
        monthlyMap[label] = { month: label, income: 0, expense: 0 };
      }
    }

    const startCurrentMs = startCurrent.getTime();
    const endCurrentMs = endCurrent.getTime();
    const startPrevMs = startPrevious.getTime();
    const endPrevMs = endPrevious.getTime();

    const isAllWallets = !walletId || walletId === "ALL";

    txs.forEach((tx: any) => {
      if (isAllWallets && isTransfer(tx)) return;
      // Only INCOME/EXPENSE are cash flows; anything else must not be counted as expense.
      if (tx.type !== "INCOME" && tx.type !== "EXPENSE") return;

      const recDate = toDate(tx.recordedAt);
      const recMs = recDate.getTime();
      const { year: txY, month: txM } = getVNDateParts(tx.recordedAt);
      const amt = Number(tx.amount);
      const isIncome = tx.type === "INCOME";

      // Current Period
      if (recMs >= startCurrentMs && recMs <= endCurrentMs) {
        if (isIncome) currentIncome += amt;
        else {
          currentExpense += amt;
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
        if (isIncome) lastIncome += amt;
        else lastExpense += amt;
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

    allPriorIncome = priorTotals.income;
    allPriorExpense = priorTotals.expense;

    const initialWalletBalance = (wallets as any[]).reduce((sum, w) => {
      if (!walletId || walletId === "ALL") return sum + Number(w.balance ?? 0);
      if (walletId === "UNASSIGNED") return 0;
      return w.id === walletId ? sum + Number(w.balance ?? 0) : sum;
    }, 0);

    const openingCumulativeBalance = initialWalletBalance + (allPriorIncome - allPriorExpense);
    const closingCumulativeBalance = openingCumulativeBalance + (currentIncome - currentExpense);

    const catMap = new Map(categories.map((c: any) => [c.id, c]));
    const categorySpending = Array.from(categorySpentMap.entries())
      .map(([catId, total]) => {
        const cat = catMap.get(catId);
        return {
          name: cat?.name || "Khác",
          value: total,
          color: cat?.color || "#ea580c",
          icon: cat?.icon || "📁",
        };
      })
      .sort((a, b) => b.value - a.value);

    const monthlyTrend = Object.values(monthlyMap);

    // Tổng hợp chi tiêu theo Tag chi tiết trong kỳ
    const currentPeriodExpenses = txs
      .filter((tx: any) => {
        if (isAllWallets && isTransfer(tx)) return false;
        if (tx.type !== "EXPENSE") return false;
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
      <ReportClient
        currentMonthName={filterDate.label}
        currentMonthIncome={currentIncome}
        currentMonthExpense={currentExpense}
        lastMonthIncome={lastIncome}
        lastMonthExpense={lastExpense}
        openingCumulativeBalance={openingCumulativeBalance}
        closingCumulativeBalance={closingCumulativeBalance}
        categorySpending={categorySpending}
        tagSpending={tagSpending}
        monthlyTrend={monthlyTrend}
        currentMonth={filterDate.month}
        currentYear={filterDate.year}
        isYearly={isYearly}
      />
    );
  } catch (error) {
    console.error("Failed to load reports data:", error);
    return (
      <div className="card text-center text-danger py-12">
        <p>Đã xảy ra lỗi khi tải dữ liệu báo cáo.</p>
      </div>
    );
  }
}
