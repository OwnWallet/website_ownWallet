import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { formatCurrency, formatMetric, getFilterDateRange, getVNDateParts, serializeData, toInstant } from "@/lib/utils";
import { isRealFlow, percentOf } from "@/lib/finance";
import { sumMoney } from "@/lib/money";
import { applyWalletScope } from "@/lib/tx-aggregates";
import { listTags } from "@/lib/tags-db";
import { getProjectBudgets, type ProjectBudgetView } from "@/lib/project-budgets-db";
import { BUDGET_GROUP_LABEL, BUDGET_GROUP_TARGET, budgetGroupOf, budgetPace, groupShares, type RolloverMode } from "@/lib/budget-insights";
import { ProjectBudgets } from "./project-budgets";
import { getAutoRolloverBudgets, type EnrichedBudgetItem } from "@/lib/budget-rollover";
import { BudgetListClient } from "./budget-list-client";
import { FitAmount } from "@/components/ui/fit-amount";
import { PiggyBank, TrendingDown, AlertCircle, Wallet } from "lucide-react";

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
  let projects: ProjectBudgetView[] = [];
  let tagNames: string[] = [];
  let income = 0;
  let shares: ReturnType<typeof groupShares> = [];

  try {
    const [autoBudgetData, cList, projectList, tags, periodTxs] = await Promise.all([
      getAutoRolloverBudgets(userId, filterDate.month, filterDate.year, selectedWalletId),
      db.orm.public.Category
        .where((c) => c.userId.eq(userId))
        .where((c) => c.type.eq("EXPENSE"))
        .where({ isHidden: false })
        .all(),
      getProjectBudgets(userId),
      listTags(userId),
      applyWalletScope(
        db.orm.public.Transaction
          .select("amount", "type", "note", "categoryId")
          .where((t) => t.userId.eq(userId))
          .where((t) => t.recordedAt.gte(toInstant(filterDate.from)))
          .where((t) => t.recordedAt.lte(toInstant(filterDate.to))),
        selectedWalletId
      )
        .include("category", (c: any) => c)
        .all(),
    ]);

    budgets = autoBudgetData.budgets;
    totalBaseLimit = autoBudgetData.totalBaseLimit;
    totalRolloverAmount = autoBudgetData.totalRolloverAmount;
    totalLimit = autoBudgetData.totalEffectiveLimit;
    totalSpent = autoBudgetData.totalSpent;
    expenseCategories = serializeData(cList);
    projects = projectList;
    tagNames = tags.map((t) => t.name);
    const real = (periodTxs as any[]).filter((t) => isRealFlow(t, t.category?.type));
    income = sumMoney(real.filter((t) => t.type === "INCOME").map((t) => Number(t.amount)));
    shares = groupShares(
      income,
      real
        .filter((t) => t.type === "EXPENSE")
        .map((t) => ({ group: budgetGroupOf(t.category ?? { name: "" }), amount: Number(t.amount) }))
    );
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

  // Nhịp chi chỉ có nghĩa với tháng đang diễn ra
  const today = getVNDateParts(new Date());
  const isCurrentMonth = filterDate.month === today.month && filterDate.year === today.year;
  const daysInMonth = new Date(Date.UTC(today.year, today.month, 0)).getUTCDate();
  const totalPace = isCurrentMonth && totalLimit > 0 ? budgetPace(totalLimit, totalSpent, today.day, daysInMonth) : null;

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Page Header */}
      <PageHeader
        icon={Wallet}
        title={pageTitle("/budget")}
        subtitle={<>Thiết lập hạn mức chi tiêu theo danh mục • Tự động kết chuyển số dư theo thời gian thực ({filterDate.label})</>}
      />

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
          <p className="kpi-card-sub">{remaining >= 0 ? totalPace ? `Được chi ${formatCurrency(totalPace.safePerDay)} mỗi ngày trong ${totalPace.daysLeft} ngày còn lại` : "Trong hạn mức" : "Vượt ngân sách"}</p>
        </div>
      </div>

      {/* Budget List + Interactive Upsert Form */}
      <BudgetListClient
        // Đổi tháng / năm → bỏ các mục đang chọn, tránh xóa nhầm ngân sách tháng khác
        key={`${filterDate.month}-${filterDate.year}`}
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
          pace: isCurrentMonth ? budgetPace(b.limitAmount, b.spent, today.day, daysInMonth) : null,
          budgetGroup: budgetGroupOf(b.category ?? { name: "" }),
          rolloverMode: (b.category?.rolloverMode ?? "POSITIVE") as RolloverMode,
          rolloverCap: b.category?.rolloverCap == null ? null : Number(b.category.rolloverCap),
        }))}
        expenseCategories={expenseCategories}
        filterMonth={filterDate.month}
        filterYear={filterDate.year}
        isMonthAll={filterDate.month === "ALL"}
        filterLabel={filterDate.label}
      />

      <section className="card space-y-3" aria-labelledby="rule-503020">
        <div>
          <h2 id="rule-503020" className="text-base font-bold text-foreground">Quy tắc 50/30/20</h2>
          <p className="text-xs text-muted-foreground">
            {income > 0
              ? `Trên thu nhập ${formatCurrency(income)} của ${filterDate.label.toLowerCase()}. Đổi nhóm của danh mục bằng nút bút chì ở thẻ ngân sách.`
              : `${filterDate.label} chưa có thu nhập nên chưa tính được tỷ lệ.`}
          </p>
        </div>
        {income > 0 && (
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {shares.map((g) => {
              const target = BUDGET_GROUP_TARGET[g.group];
              const ok = g.group === "SAVINGS" ? g.percent >= target : g.percent <= target;
              return (
                <div key={g.group}>
                  <dt className="text-xs text-muted-foreground">{BUDGET_GROUP_LABEL[g.group]} (mục tiêu {target}%)</dt>
                  <dd className={`text-lg font-bold tabular-nums ${ok ? "text-emerald-700" : "text-rose-700"}`}>{formatMetric(g.percent)}%</dd>
                  <dd className="text-xs text-muted-foreground tabular-nums">{formatCurrency(g.amount)}</dd>
                </div>
              );
            })}
          </dl>
        )}
      </section>

      <ProjectBudgets projects={projects} tagNames={tagNames} />
    </div>
  );
}
