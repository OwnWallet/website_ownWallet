import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { allocation, portfolioSummary, type Holding } from "@/lib/investment-math";
import { addMoney } from "@/lib/money";
import { formatCurrency, formatMetric, serializeData, toDate } from "@/lib/utils";
import { redirect } from "next/navigation";
import { InvestmentListClient } from "./investment-list-client";
import { AllocationPanel } from "./allocation-panel";
import { RefreshPricesButton } from "./refresh-prices-button";
import { AddInvestmentForm } from "./add-investment-form";
import { TrendingUp, Briefcase, BarChart3, Coins } from "lucide-react";
import { FitAmount } from "@/components/ui/fit-amount";
import { getWallets } from "@/actions/wallets";

export const metadata = { title: pageTitle("/investments") };

export default async function InvestmentsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  const now = new Date();
  const [investments, wallets, targets] = await Promise.all([
    db.orm.public.Investment
      .where((inv) => inv.userId.eq(session.user.id))
      .include("logs", (log) => log.orderBy((l) => l.recordedAt.desc()))
      .include("incomes", (i) => i.orderBy((x) => x.recordedAt.desc()))
      .orderBy((inv) => inv.createdAt.desc())
      .all(),
    getWallets(),
    db.orm.public.AllocationTarget.where({ userId: session.user.id }).all(),
  ]);

  const holdings: Holding[] = (investments as any[]).map((inv) => ({
    quantity: Number(inv.quantity),
    buyPrice: Number(inv.buyPrice),
    currentPrice: Number(inv.currentPrice) || Number(inv.buyPrice),
    logs: (inv.logs as any[]).map((l) => ({
      action: l.action,
      quantity: Number(l.quantity),
      price: Number(l.price),
      feeAmount: Number(l.feeAmount ?? 0),
      taxAmount: Number(l.taxAmount ?? 0),
      realizedPnl: l.realizedPnl == null ? null : Number(l.realizedPnl),
      recordedAt: toDate(l.recordedAt),
    })),
    cashIncomes: (inv.incomes as any[]).filter((i) => i.kind === "CASH").map((i) => ({ amount: Number(i.amount), recordedAt: toDate(i.recordedAt) })),
  }));
  const { invested: totalInvested, value: totalCurrentValue, unrealized: totalPnL, realized, income, xirr } = portfolioSummary(holdings, now);
  const totalPnLPercent = totalInvested > 0 ? (totalPnL / totalInvested) * 100 : 0;
  const isProfit = totalPnL >= 0;
  const earned = addMoney(realized, income);
  const allocationRows = allocation(
    (investments as any[]).map((inv, i) => ({ assetType: inv.assetType ?? "OTHER", value: holdings[i].quantity * holdings[i].currentPrice })),
    new Map((targets as any[]).map((t) => [t.assetType, Number(t.percent)]))
  ).filter((r) => r.value > 0 || r.target);

  const plainInvestments = serializeData(investments);

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Page Header */}
      <PageHeader
      icon={TrendingUp}
      title={pageTitle("/investments")}
      subtitle={<>Theo dõi cổ phiếu, crypto, vàng và các tài sản sinh lời</>}
      iconClassName="bg-gradient-to-br from-blue-500 to-indigo-600"
    />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 stagger-children">
        <div className="kpi-card" style={{ "--kpi-accent": "#2563eb" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-blue-100 text-blue-600">
              <Briefcase size={18} />
            </div>
            <span className="kpi-card-label text-blue-700">Tổng vốn đầu tư</span>
          </div>
          <p className="kpi-card-value text-foreground"><FitAmount>{formatCurrency(totalInvested)}</FitAmount></p>
          <p className="kpi-card-sub">Tổng vốn bỏ ra</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "#7c3aed" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-violet-100 text-violet-600">
              <BarChart3 size={18} />
            </div>
            <span className="kpi-card-label text-violet-700">Giá trị hiện tại</span>
          </div>
          <p className="kpi-card-value text-foreground"><FitAmount>{formatCurrency(totalCurrentValue)}</FitAmount></p>
          <p className="kpi-card-sub">Giá trị thị trường</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": isProfit ? "#059669" : "#e11d48" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className={`kpi-card-icon ${isProfit ? "bg-emerald-100 text-emerald-600" : "bg-rose-100 text-rose-600"}`}>
              <TrendingUp size={18} />
            </div>
            <span className={`kpi-card-label ${isProfit ? "text-emerald-700" : "text-rose-700"}`}>Lãi lỗ chưa chốt</span>
          </div>
          <p className={`kpi-card-value ${isProfit ? "text-emerald-600" : "text-rose-600"}`}>
            <FitAmount>
              {totalPnL > 0 ? "+" : ""}
              {formatCurrency(totalPnL)}
            </FitAmount>
          </p>
          <p className="kpi-card-sub">{formatMetric(totalPnLPercent)}% {isProfit ? "lợi nhuận" : "lỗ"}</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "#0d9488" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-teal-100 text-teal-700">
              <Coins size={18} />
            </div>
            <span className="kpi-card-label text-teal-800">Đã chốt và cổ tức</span>
          </div>
          <p className={`kpi-card-value ${earned >= 0 ? "text-foreground" : "text-rose-600"}`}><FitAmount>{formatCurrency(earned)}</FitAmount></p>
          <p className="kpi-card-sub">
            {xirr === null ? "Lợi suất năm hiện sau 90 ngày đầu tư" : `Lợi suất năm (XIRR) ${formatMetric(xirr * 100)}%`}
          </p>
        </div>
      </div>

      {allocationRows.length > 0 && <AllocationPanel rows={allocationRows} />}

      {/* Add Form */}
      {(investments as any[]).some((i) => i.priceSource) && (
        <div className="flex justify-end">
          <RefreshPricesButton />
        </div>
      )}
      <AddInvestmentForm wallets={wallets} />

      {/* Investment Cards Grid with Bulk Delete */}
      <InvestmentListClient investments={plainInvestments} wallets={wallets} />
    </div>
  );
}
