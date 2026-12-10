import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatCurrency, serializeData } from "@/lib/utils";
import { DebtActions } from "./debt-actions";
import { DebtListClient } from "./debt-list-client";
import { DebtSyncModal } from "./debt-sync-modal";
import { DebtCalculatorModal } from "./debt-calculator-modal";
import { HandCoins, TrendingDown, TrendingUp } from "lucide-react";
import { FitAmount } from "@/components/ui/fit-amount";



import { getWallets } from "@/actions/wallets";

export const metadata = { title: pageTitle("/debts") };

export default async function DebtsPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  let debts: any[] = [];
  let wallets: any[] = [];
  try {
    const [fetchedDebts, fetchedWallets] = await Promise.all([
      db.orm.public.Debt
        .where((d) => d.userId.eq(userId))
        .orderBy((d) => d.createdAt.desc())
        .all(),
      getWallets(),
    ]);
    debts = fetchedDebts;
    wallets = fetchedWallets;
  } catch (error) {
    console.error("Failed to fetch debts data:", error);
    return (
      <div className="empty-state">
        <span className="empty-state-icon">⚠️</span>
        <p className="empty-state-title text-rose-600">Đã có lỗi xảy ra khi tải dữ liệu nợ.</p>
      </div>
    );
  }

  const plainDebts = serializeData(debts);
  const owes = plainDebts.filter((d: any) => d.direction === "OWE");
  const oweds = plainDebts.filter((d: any) => d.direction === "OWED");

  // Chỉ đếm khoản chưa hoàn tất để hiển thị đúng số lượng
  const openOwes = owes.filter((d: any) => d.status !== "PAID");
  const openOweds = oweds.filter((d: any) => d.status !== "PAID");

  const totalOwe = openOwes.reduce((sum: number, d: any) => sum + Number(d.amount) - Number(d.paidAmount), 0);
  const totalOwed = openOweds.reduce((sum: number, d: any) => sum + Number(d.amount) - Number(d.paidAmount), 0);

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Page Header */}
      <PageHeader
        icon={HandCoins}
        title={pageTitle("/debts")}
        subtitle={<>Theo dõi các khoản vay và cho vay</>}
        iconClassName="bg-gradient-to-br from-amber-500 to-orange-600"
        actions={
          <>
            <DebtCalculatorModal />
          <DebtSyncModal />
          </>
        }
      />

      {/* Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 stagger-children">
        <div className="kpi-card" style={{ "--kpi-accent": "#e11d48" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-rose-100 text-rose-600">
              <TrendingDown size={18} />
            </div>
            <span className="kpi-card-label text-rose-700">Tổng nợ phải trả</span>
          </div>
          <p className="kpi-card-value text-rose-600"><FitAmount>{formatCurrency(totalOwe)}</FitAmount></p>
          <p className="kpi-card-sub">{openOwes.length} khoản nợ đang mở</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "#059669" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-emerald-100 text-emerald-600">
              <TrendingUp size={18} />
            </div>
            <span className="kpi-card-label text-emerald-700">Tổng nợ phải thu</span>
          </div>
          <p className="kpi-card-value text-emerald-600"><FitAmount>{formatCurrency(totalOwed)}</FitAmount></p>
          <p className="kpi-card-sub">{openOweds.length} khoản đang chờ thu</p>
        </div>
      </div>

      {/* Add Debt Action */}
      <DebtActions existingDebts={plainDebts} wallets={wallets} />

      {/* Debt Lists with Bulk Delete */}
      <DebtListClient owes={owes} oweds={oweds} wallets={wallets} />
    </div>
  );
}
