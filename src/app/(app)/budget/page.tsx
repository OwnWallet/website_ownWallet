import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { formatCurrency, formatMetric, getFilterDateRange, serializeData } from "@/lib/utils";
import { percentOf } from "@/lib/finance";
import { getAutoRolloverBudgets, type EnrichedBudgetItem } from "@/lib/budget-rollover";
import { BudgetListClient } from "./budget-list-client";
import { FitAmount } from "@/components/ui/fit-amount";
import { PiggyBank, TrendingDown, AlertCircle, Wallet, Sparkles } from "lucide-react";

interface BudgetPageProps {
  searchParams: Promise<{
    month?: string;
    year?: string;
    wallet?: string;
  }>;
}

export const metadata = { title: pageTitle("/budget") };

export default async function BudgetPage({ searchParams }: BudgetPageProps) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const resolvedSearchParams = (await searchParams) || {};
  const filterDate = getFilterDateRange(resolvedSearchParams.month, resolvedSearchParams.year);
  const cookieStore = await cookies();
  const savedCookieWallet = cookieStore.get("ownwallet_selected_wallet")?.value;
  const selectedWalletId = resolvedSearchParams.wallet || savedCookieWallet || "ALL";

  let budgets: EnrichedBudgetItem[] = [];
  let expenseCategories: any[] = [];
  let totalBaseLimit = 0;
  let totalRolloverAmount = 0;
  let totalLimit = 0;
  let totalSpent = 0;

  try {
    const [autoBudgetData, cList] = await Promise.all([
      getAutoRolloverBudgets(userId, filterDate.month, filterDate.year, selectedWalletId),
      db.orm.public.Category
        .where((c) => c.userId.eq(userId))
        .where((c) => c.type.eq("EXPENSE"))
        .all(),
    ]);

    budgets = autoBudgetData.budgets;
    totalBaseLimit = autoBudgetData.totalBaseLimit;
    totalRolloverAmount = autoBudgetData.totalRolloverAmount;
    totalLimit = autoBudgetData.totalEffectiveLimit;
    totalSpent = autoBudgetData.totalSpent;
    expenseCategories = serializeData(cList);
  } catch (error) {
    console.error("Failed to fetch budget data:", error);
    return (
      <div className="empty-state">
        <span className="empty-state-icon">⚠️</span>
        <p className="empty-state-title text-rose-600">Đã có lỗi xảy ra khi tải dữ liệu ngân sách.</p>
      </div>
    );
  }

  const overallPercent = percentOf(totalSpent, totalLimit);
  const remaining = totalLimit - totalSpent;

  const prevMonthLabel =
    typeof filterDate.month === "number"
      ? `Tháng ${filterDate.month === 1 ? 12 : filterDate.month - 1}/${
          filterDate.month === 1 ? filterDate.year - 1 : filterDate.year
        }`
      : "tháng trước";

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Page Header */}
      <PageHeader
        icon={Wallet}
        title={pageTitle("/budget")}
        subtitle={<>Thiết lập hạn mức chi tiêu theo danh mục • Tự động kết chuyển số dư theo thời gian thực ({filterDate.label})</>}
      />

      {/* Automatic Real-time Rollover Banner */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 text-emerald-950 shadow-2xs">
        <div className="flex items-center gap-2.5 text-xs min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Sparkles size={15} />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-emerald-900">
              Cơ chế tự động cộng dồn số dư theo thời gian thực đang bật
            </p>
            <p className="text-emerald-800/90 mt-0.5">
              {totalRolloverAmount > 0 ? (
                <>
                  Đã tự động cộng <strong>+{formatCurrency(totalRolloverAmount)}</strong> hạn mức chưa tiêu từ{" "}
                  <strong>{prevMonthLabel}</strong> vào tổng ngân sách <strong>{filterDate.label.toLowerCase()}</strong>.
                </>
              ) : (
                <>
                  Hệ thống tự động kế thừa ngân sách định kỳ và cộng phần hạn mức chưa sử dụng từ {prevMonthLabel.toLowerCase()} sang{" "}
                  {filterDate.label.toLowerCase()} mà không cần kích hoạt thủ công.
                </>
              )}
            </p>
          </div>
        </div>
      </div>

      {/* Top Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 stagger-children">
        <div className="kpi-card" style={{ "--kpi-accent": "var(--brand)" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-orange-100 text-orange-600">
              <PiggyBank size={18} />
            </div>
            <span className="kpi-card-label min-w-0 truncate text-orange-700">Tổng ngân sách khả dụng</span>
          </div>
          <p className="kpi-card-value text-foreground min-w-0">
            <FitAmount>{formatCurrency(totalLimit)}</FitAmount>
          </p>
          <p className="kpi-card-sub">
            {totalRolloverAmount > 0
              ? `Gốc: ${formatCurrency(totalBaseLimit)} + Dư T.trước: +${formatCurrency(totalRolloverAmount)}`
              : `${filterDate.label} (Tự động kết chuyển)`}
          </p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "#e11d48" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-rose-100 text-rose-600">
              <TrendingDown size={18} />
            </div>
            <span className="kpi-card-label min-w-0 truncate text-rose-700">Đã chi tiêu</span>
          </div>
          <p className="kpi-card-value text-rose-600 min-w-0">
            <FitAmount>{formatCurrency(totalSpent)}</FitAmount>
          </p>
          <p className="kpi-card-sub">Tỷ lệ: {formatMetric(overallPercent)}%</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": remaining >= 0 ? "#059669" : "#e11d48" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className={`kpi-card-icon ${remaining >= 0 ? "bg-emerald-100 text-emerald-600" : "bg-rose-100 text-rose-600"}`}>
              <AlertCircle size={18} />
            </div>
            <span className={`kpi-card-label min-w-0 truncate ${remaining >= 0 ? "text-emerald-700" : "text-rose-700"}`}>Còn lại</span>
          </div>
          <p className={`kpi-card-value min-w-0 ${remaining >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
            <FitAmount>{formatCurrency(remaining)}</FitAmount>
          </p>
          <p className="kpi-card-sub">{remaining >= 0 ? "Trong tầm kiểm soát" : "Vượt ngân sách"}</p>
        </div>
      </div>

      {/* Budget List + Interactive Upsert Form */}
      <BudgetListClient
        budgets={budgets.map((b) => ({
          id: b.id,
          categoryId: b.categoryId,
          month: b.month,
          year: b.year,
          categoryName: b.category?.name || "Chung",
          categoryIcon: b.category?.icon || "📂",
          categoryColor: b.category?.color || "#ea580c",
          baseLimit: b.baseLimit,
          rolloverAmount: b.rolloverAmount,
          prevMonth: b.prevMonth,
          prevYear: b.prevYear,
          limit: b.limitAmount,
          spent: b.spent,
          percent: b.percent,
        }))}
        expenseCategories={expenseCategories}
        filterMonth={filterDate.month}
        filterYear={filterDate.year}
        isMonthAll={filterDate.month === "ALL"}
        filterLabel={filterDate.label}
      />
    </div>
  );
}
