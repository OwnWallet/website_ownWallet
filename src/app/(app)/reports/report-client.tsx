"use client";


import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CategoryPieChart } from "@/components/ui/CategoryPieChart";
import { MonthComparisonChart } from "@/components/ui/MonthComparisonChart";
import { formatCurrency, formatMetric } from "@/lib/utils";
import { FitAmount } from "@/components/ui/fit-amount";
import { pctChange } from "@/lib/finance";
import { subMoney } from "@/lib/money";
import {
  exportTransactionsCSV,
  generateAiFinancialReport,
  type AiFinancialAdvice,
} from "@/actions/reports";
import {
  Download,
  FileSpreadsheet,
  Printer,
  TrendingUp,
  TrendingDown,
  PieChart as PieIcon,
  BarChart3,
  Loader2,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Lightbulb,
  Tag as TagIcon,
} from "lucide-react";
import type { TagSpendingItem } from "@/lib/constants";

interface CategorySpend {
  id: string;
  name: string;
  value: number;
  color: string;
  icon?: string | null;
}

interface MonthItem {
  month: string;
  /** Query kỳ tương ứng, ví dụ "month=3&year=2026" */
  period: string;
  income: number;
  expense: number;
}

interface Props {
  currentMonthName: string;
  currentMonthIncome: number;
  currentMonthExpense: number;
  lastMonthIncome: number;
  lastMonthExpense: number;
  openingCumulativeBalance: number;
  closingCumulativeBalance: number;
  /** Dư nợ thẻ tín dụng cuối kỳ — hiển thị riêng, không gộp vào số dư tài khoản */
  creditCardDebt?: number;
  /** Phạm vi số dư: ALL/BANK/CASH = tài khoản tiền, CREDIT = thẻ, UNASSIGNED = chưa gán ví */
  balanceScopeKind?: "ALL" | "UNASSIGNED" | "BANK" | "CASH" | "CREDIT" | "NONE";
  categorySpending: CategorySpend[];
  tagSpending?: TagSpendingItem[];
  monthlyTrend: MonthItem[];
  currentMonth: number | "ALL";
  currentYear: number;
  isYearly?: boolean;
  walletId?: string;
}

export function ReportClient({
  currentMonthName,
  currentMonthIncome,
  currentMonthExpense,
  lastMonthIncome,
  lastMonthExpense,
  openingCumulativeBalance,
  closingCumulativeBalance,
  creditCardDebt = 0,
  balanceScopeKind = "ALL",
  categorySpending,
  tagSpending = [],
  monthlyTrend,
  currentMonth: _currentMonth,
  currentYear,
  isYearly = false,
  walletId = "ALL",
}: Props) {
  const router = useRouter();
  /** Mở sổ giao dịch với đúng kỳ + ví của báo cáo và bộ lọc điền sẵn */
  const drillHref = (extra: string, period = `month=${_currentMonth}&year=${currentYear}`) =>
    `/transactions?${period}&wallet=${encodeURIComponent(walletId)}&${extra}`;
  const [downloading, setDownloading] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [aiAdvice, setAiAdvice] = useState<AiFinancialAdvice | null>(null);
  const [breakdownView, setBreakdownView] = useState<"category" | "tag">("category");

  const netLast = subMoney(lastMonthIncome, lastMonthExpense);
  // Biến động số dư trong kỳ = cuối kỳ − đầu kỳ (khác thu − chi khi có chi tiêu bằng thẻ tín dụng / chuyển khoản)
  const balanceChange = subMoney(closingCumulativeBalance, openingCumulativeBalance);
  const balanceLabel =
    balanceScopeKind === "CREDIT" ? "Số dư thẻ" : balanceScopeKind === "UNASSIGNED" ? "Chưa gán ví" : "Số dư tài khoản";

  const prevMonthNum =
    !isYearly && typeof _currentMonth === "number"
      ? _currentMonth === 1
        ? 12
        : _currentMonth - 1
      : 12;
  const prevShortLabel = isYearly ? `Năm ${currentYear - 1}` : `T${prevMonthNum}`;
  const currShortLabel = isYearly ? `Năm ${currentYear}` : `T${_currentMonth}`;

  // Keep the change as a number; format only when rendering (formatMetric returns
  // a vi-VN string like "12,5", and Number("12,5") is NaN).
  const incomeChange = pctChange(currentMonthIncome, lastMonthIncome);
  const expenseChange = pctChange(currentMonthExpense, lastMonthExpense);

  const comparePeriodLabel = isYearly ? "năm trước" : "tháng trước";

  async function handleExportCSV() {
    try {
      setDownloading(true);
      const res = await exportTransactionsCSV({
        month: String(_currentMonth),
        year: String(currentYear),
        wallet: walletId,
      });
      if (res?.success && res.csv) {
        const blob = new Blob([res.csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = res.filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast.success("Đã xuất báo cáo CSV thành công!");
      }
    } catch (err) {
      console.error(err);
      toast.error("Không thể xuất file CSV");
    } finally {
      setDownloading(false);
    }
  }

  async function handleAnalyzeAI() {
    try {
      setAnalyzingAi(true);
      const res = await generateAiFinancialReport({
        periodName: currentMonthName,
        currentIncome: currentMonthIncome,
        currentExpense: currentMonthExpense,
        lastIncome: lastMonthIncome,
        lastExpense: lastMonthExpense,
        closingBalance: closingCumulativeBalance,
        topCategories: categorySpending.slice(0, 5).map((c) => ({
          name: c.name,
          value: c.value,
        })),
        topTags: tagSpending.slice(0, 5).map((t) => ({
          name: t.name,
          categoryName: t.categoryName,
          value: t.value,
        })),
      });
      if (res?.success && res.advice) {
        setAiAdvice(res.advice);
        toast.success("Đã hoàn tất phân tích báo cáo tài chính!");
      }
    } catch (err) {
      console.error(err);
      toast.error("Không thể phân tích báo cáo lúc này.");
    } finally {
      setAnalyzingAi(false);
    }
  }

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Header */}
      <PageHeader
        icon={BarChart3}
        title={pageTitle("/reports")}
        subtitle={<>Tổng quan dòng tiền, tỷ trọng chi tiêu và so sánh chu kỳ tài chính</>}
        iconClassName="bg-gradient-to-br from-indigo-500 to-purple-600"
        actions={
          <>
            <button
            type="button"
            onClick={handleAnalyzeAI}
            disabled={analyzingAi}
            className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-2 border-indigo-500/30 text-indigo-700 hover:bg-indigo-500/10"
          >
            {analyzingAi ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Sparkles size={14} className="text-indigo-600" />
            )}
            <span>{analyzingAi ? "Đang phân tích..." : "Phân tích tài chính"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCSV}
            disabled={downloading}
            className="btn-primary py-2 px-4 text-xs inline-flex items-center gap-2"
          >
            {downloading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            <span>{downloading ? "Đang xuất CSV..." : "CSV"}</span>
          </button>
          <a
            href={`/api/export?month=${_currentMonth}&year=${currentYear}&wallet=${encodeURIComponent(walletId)}`}
            download
            className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-2"
          >
            <FileSpreadsheet size={14} aria-hidden="true" /> Excel
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-2"
          >
            <Printer size={14} aria-hidden="true" /> In / PDF
          </button>
          </>
        }
      />

      {/* Trợ lý AI Phân tích Tài chính (Gemini Financial Coach) */}
      {aiAdvice && (
        <div className="card p-5 border-indigo-500/30 bg-gradient-to-br from-indigo-500/10 via-purple-500/5 to-transparent space-y-4 animate-fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-8 h-8 shrink-0 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                <Sparkles size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Nhận định tài chính ({currentMonthName})</span>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700">
                    {aiAdvice.source === "gemini" ? "Gemini AI" : "Phân tích tự động"}
                  </span>
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">{aiAdvice.summary}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAiAdvice(null)}
              className="shrink-0 text-xs text-muted-foreground hover:text-foreground px-2 py-1 rounded-md"
            >
              Ẩn
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            {/* Điểm sáng */}
            <div className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-2">
              <p className="font-bold text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 size={14} />
                <span>Điểm sáng tài chính</span>
              </p>
              {aiAdvice.highlights.length === 0 ? (
                <p className="text-muted-foreground">Đang theo dõi thêm dữ liệu kỳ này.</p>
              ) : (
                <ul className="space-y-1.5 text-foreground/90">
                  {aiAdvice.highlights.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">• {item}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Cảnh báo */}
            <div className="p-3.5 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-2">
              <p className="font-bold text-rose-700 flex items-center gap-1.5">
                <AlertTriangle size={14} />
                <span>Điểm cần lưu ý</span>
              </p>
              {aiAdvice.warnings.length === 0 ? (
                <p className="text-emerald-700 font-medium">
                  Không phát hiện rủi ro thâm hụt hay vượt chi bất thường trong kỳ này.
                </p>
              ) : (
                <ul className="space-y-1.5 text-foreground/90">
                  {aiAdvice.warnings.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">• {item}</li>
                  ))}
                </ul>
              )}
            </div>

            {/* Khuyến nghị hành động */}
            <div className="p-3.5 rounded-xl bg-amber-500/5 border border-amber-500/20 space-y-2">
              <p className="font-bold text-amber-800 flex items-center gap-1.5">
                <Lightbulb size={14} />
                <span>Khuyến nghị hành động</span>
              </p>
              <ul className="space-y-1.5 text-foreground/90">
                {aiAdvice.actionableTips.map((item, idx) => (
                  <li key={idx} className="leading-relaxed">• {item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}


      {/* MoM / YoY Performance Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 stagger-children">
        {/* Income Card */}
        <div className="card p-5 border-emerald-500/20 bg-emerald-500/5 space-y-2 min-w-0 overflow-hidden">
          <div className="flex justify-between items-center gap-2 text-xs text-muted">
            <span className="font-semibold text-emerald-700 min-w-0 truncate">Thu nhập ({currentMonthName})</span>
            <span className="p-1 rounded-md bg-emerald-500/20 text-emerald-600 shrink-0">
              <TrendingUp size={14} />
            </span>
          </div>
          <p className="text-2xl font-bold text-emerald-600"><FitAmount>{formatCurrency(currentMonthIncome)}</FitAmount></p>
          <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1">
            {incomeChange !== null ? (
              <span
                className={`font-semibold ${
                  incomeChange >= 0 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {incomeChange >= 0 ? "+" : ""}
                {formatMetric(incomeChange)}%
              </span>
            ) : (
              <span className="text-muted-foreground">N/A</span>
            )}
            <span>so với {comparePeriodLabel} ({formatCurrency(lastMonthIncome)})</span>
          </div>
        </div>

        {/* Expense Card */}
        <div className="card p-5 border-rose-500/20 bg-rose-500/5 space-y-2 min-w-0 overflow-hidden">
          <div className="flex justify-between items-center gap-2 text-xs text-muted">
            <span className="font-semibold text-rose-700 min-w-0 truncate">Chi tiêu ({currentMonthName})</span>
            <span className="p-1 rounded-md bg-rose-500/20 text-rose-600 shrink-0">
              <TrendingDown size={14} />
            </span>
          </div>
          <p className="text-2xl font-bold text-rose-600"><FitAmount>{formatCurrency(currentMonthExpense)}</FitAmount></p>
          <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1">
            {expenseChange !== null ? (
              <span
                className={`font-semibold ${
                  expenseChange <= 0 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {expenseChange > 0 ? "+" : ""}
                {formatMetric(expenseChange)}%
              </span>
            ) : (
              <span className="text-muted-foreground">N/A</span>
            )}
            <span>so với {comparePeriodLabel} ({formatCurrency(lastMonthExpense)})</span>
          </div>
        </div>

        {/* Cumulative Closing Balance Card */}
        <div className="card p-5 border-border-strong bg-elevated/40 space-y-2 min-w-0 overflow-hidden">
          <div className="flex justify-between items-center gap-2 text-xs text-muted">
            <span className="font-semibold text-foreground min-w-0 truncate">{balanceLabel} ({currShortLabel})</span>
            <span className="p-1 rounded-md bg-elevated text-primary shrink-0">
              <BarChart3 size={14} />
            </span>
          </div>
          <p
            className={`text-2xl font-bold ${
              closingCumulativeBalance >= 0 ? "text-emerald-600" : "text-rose-600"
            }`}
          >
            <FitAmount>
              {closingCumulativeBalance > 0 ? "+" : ""}
              {formatCurrency(closingCumulativeBalance)}
            </FitAmount>
          </p>
          <div className="text-xs text-muted-foreground pt-1 flex flex-wrap items-center gap-x-2">
            <span>
              Đầu kỳ (hết {prevShortLabel}):{" "}
              <strong className={openingCumulativeBalance >= 0 ? "text-emerald-600" : "text-rose-600"}>
                {openingCumulativeBalance > 0 ? "+" : ""}{formatCurrency(openingCumulativeBalance)}
              </strong>
            </span>
            <span>·</span>
            <span>
              Biến động {currShortLabel}:{" "}
              <strong className={balanceChange >= 0 ? "text-emerald-600" : "text-rose-600"}>
                {balanceChange > 0 ? "+" : ""}{formatCurrency(balanceChange)}
              </strong>
            </span>
          </div>
          {creditCardDebt > 0 && (
            <p className="text-[11px] text-indigo-700 font-semibold">
              Dư nợ thẻ tín dụng (tính riêng): {formatCurrency(creditCardDebt)}
            </p>
          )}
          <p className="text-[11px] text-amber-800/90 font-semibold">
            Riêng biến động {prevShortLabel}: {netLast > 0 ? "+" : ""}{formatCurrency(netLast)}
          </p>
        </div>
      </div>

      {/* Main Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Category & Tag Breakdown */}
        <div className="lg:col-span-5 card p-5 space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-bold flex items-center gap-2">
                {breakdownView === "category" ? (
                  <PieIcon size={16} className="text-primary" />
                ) : (
                  <TagIcon size={16} className="text-primary" />
                )}
                {breakdownView === "category"
                  ? "Cơ cấu theo danh mục"
                  : "Chi tiêu theo Tag chi tiết"}
              </h2>
              <p className="text-xs text-muted mt-0.5">{currentMonthName}</p>
            </div>

            {/* View Switcher Toggle */}
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg border border-border text-xs shrink-0">
              <button
                type="button"
                onClick={() => setBreakdownView("category")}
                className={`px-2.5 py-1 rounded-md transition-all ${
                  breakdownView === "category"
                    ? "bg-primary text-white font-semibold shadow-xs"
                    : "text-muted-foreground hover:text-foreground font-medium"
                }`}
              >
                Theo Danh mục
              </button>
              <button
                type="button"
                onClick={() => setBreakdownView("tag")}
                className={`px-2.5 py-1 rounded-md transition-all flex items-center gap-1.5 ${
                  breakdownView === "tag"
                    ? "bg-primary text-white font-semibold shadow-xs"
                    : "text-muted-foreground hover:text-foreground font-medium"
                }`}
              >
                <span>Theo Tag</span>
                {tagSpending.length > 0 && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                      breakdownView === "tag"
                        ? "bg-white/25 text-white"
                        : "bg-slate-200 text-slate-700"
                    }`}
                  >
                    {tagSpending.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {breakdownView === "category" ? (
            <>
              <CategoryPieChart
                data={categorySpending}
                onSelect={(item) => {
                  if (item.id) router.push(drillHref(`type=EXPENSE&cat=${item.id}`));
                }}
              />

              {/* Category Legends / Breakdown Table */}
              {categorySpending.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-border max-h-52 overflow-y-auto pr-1">
                  {categorySpending.map((cat) => (
                    <Link
                      key={cat.id}
                      href={drillHref(`type=EXPENSE&cat=${cat.id}`)}
                      title={`Xem giao dịch ${cat.name}`}
                      className="flex justify-between items-center gap-2 text-xs rounded-md px-1.5 py-1 -mx-1.5 hover:bg-muted transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="text-foreground font-medium min-w-0 truncate" title={cat.name}>
                          {cat.icon} {cat.name}
                        </span>
                      </div>
                      <span className="font-bold text-foreground tabular-nums shrink-0">
                        {formatCurrency(cat.value)}
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3 pt-1">
              {tagSpending.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground text-xs">
                  <TagIcon size={28} className="mx-auto mb-2 opacity-40 text-muted-foreground" />
                  <p className="font-medium text-foreground">Chưa có dữ liệu tag chi tiêu trong kỳ này.</p>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Gắn tag khi tạo giao dịch (ví dụ: #Cà phê, #Xăng xe) để theo dõi thống kê chi tiết.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-muted-foreground font-medium pb-2 border-b border-border">
                    <span>Tag & Danh mục cha</span>
                    <span>Số tiền (% tổng chi)</span>
                  </div>

                  <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
                    {tagSpending.map((item) => (
                      <div key={item.name} className="space-y-1.5 group">
                        <div className="flex justify-between items-start text-xs">
                          <div className="min-w-0 flex-1 pr-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Link
                                href={drillHref(`type=EXPENSE&q=${encodeURIComponent(item.name)}`)}
                                title={`Xem giao dịch gắn tag ${item.name}`}
                                className="font-semibold text-foreground group-hover:text-primary hover:underline transition-colors"
                              >
                                #{item.name}
                              </Link>
                              <span
                                className="text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
                                style={{
                                  backgroundColor: `${item.categoryColor}15`,
                                  color: item.categoryColor,
                                  border: `1px solid ${item.categoryColor}30`,
                                }}
                              >
                                {item.categoryName}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                ({item.count} GD)
                              </span>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-bold text-foreground tabular-nums block">
                              {formatCurrency(item.value)}
                            </span>
                            <span className="text-[10px] text-muted-foreground tabular-nums font-medium">
                              {formatMetric(item.percentage)}%
                            </span>
                          </div>
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${Math.min(item.percentage, 100)}%`,
                              backgroundColor: item.categoryColor || "var(--brand)",
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Monthly Trend Comparison (Bar) */}
        <div className="lg:col-span-7 card p-5 space-y-4 min-w-0">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <BarChart3 size={16} className="text-primary" />
              {isYearly
                ? `So sánh Thu / Chi 12 tháng năm ${currentYear}`
                : "So sánh Thu / Chi các kỳ gần đây"}
            </h2>
            <p className="text-xs text-muted mt-0.5">Biểu đồ đối chiếu thu nhập & chi tiêu</p>
          </div>

          <MonthComparisonChart
            data={monthlyTrend}
            onSelect={(item, type) => router.push(drillHref(`type=${type}`, item.period))}
          />
          <p className="text-[11px] text-muted-foreground">Bấm vào cột để xem giao dịch của tháng đó.</p>
        </div>
      </div>
    </div>
  );
}
