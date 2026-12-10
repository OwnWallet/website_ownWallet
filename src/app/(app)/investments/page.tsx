import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatCurrency, formatMetric, serializeData } from "@/lib/utils";
import { redirect } from "next/navigation";
import { InvestmentListClient } from "./investment-list-client";
import { AddInvestmentForm } from "./add-investment-form";
import { TrendingUp, Briefcase, BarChart3, Layers } from "lucide-react";
import { FitAmount } from "@/components/ui/fit-amount";


import { getWallets } from "@/actions/wallets";

export const metadata = { title: pageTitle("/investments") };

export default async function InvestmentsPage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }

  try {
    const [investments, wallets] = await Promise.all([
      db.orm.public.Investment
        .where((inv) => inv.userId.eq(session.user.id))
        .include("logs", (log) => log.orderBy((l) => l.recordedAt.desc()).limit(10))
        .orderBy((inv) => inv.createdAt.desc())
        .all(),
      getWallets(),
    ]);

    let totalInvested = 0;
    let totalCurrentValue = 0;

    investments.forEach((inv: any) => {
      totalInvested += Number(inv.buyPrice) * Number(inv.quantity);
      totalCurrentValue += (Number(inv.currentPrice) || Number(inv.buyPrice)) * Number(inv.quantity);
    });

    const totalPnL = totalCurrentValue - totalInvested;
    const totalPnLPercent = totalInvested > 0 ? (totalPnL / totalInvested) * 100 : 0;
    const isProfit = totalPnL >= 0;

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
              <span className={`kpi-card-label ${isProfit ? "text-emerald-700" : "text-rose-700"}`}>Tổng P&L</span>
            </div>
            <p className={`kpi-card-value ${isProfit ? "text-emerald-600" : "text-rose-600"}`}>
              <FitAmount>
                {totalPnL > 0 ? "+" : ""}
                {formatCurrency(totalPnL)}
              </FitAmount>
            </p>
            <p className="kpi-card-sub">{formatMetric(totalPnLPercent)}% {isProfit ? "lợi nhuận" : "lỗ"}</p>
          </div>

          <div className="kpi-card" style={{ "--kpi-accent": "#ea580c" } as React.CSSProperties}>
            <div className="kpi-card-header">
              <div className="kpi-card-icon bg-orange-100 text-orange-600">
                <Layers size={18} />
              </div>
              <span className="kpi-card-label text-orange-700">Số loại tài sản</span>
            </div>
            <p className="kpi-card-value text-foreground">{investments.length}</p>
            <p className="kpi-card-sub">Loại tài sản</p>
          </div>
        </div>

        {/* Add Form */}
        <AddInvestmentForm wallets={wallets} />

        {/* Investment Cards Grid with Bulk Delete */}
        <InvestmentListClient investments={plainInvestments} wallets={wallets} />
      </div>
    );
  } catch (error) {
    console.error(error);
    return (
      <div className="empty-state">
        <span className="empty-state-icon">⚠️</span>
        <p className="empty-state-title text-rose-600">Đã xảy ra lỗi khi tải dữ liệu đầu tư.</p>
      </div>
    );
  }
}
