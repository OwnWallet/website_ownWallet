import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getWallets } from "@/actions/wallets";
import { formatCurrency, calcPercent, formatMetric, toDate, serializeData } from "@/lib/utils";
import { Target, TrendingUp, PiggyBank } from "lucide-react";
import { getWalletKind } from "@/lib/credit-card";
import { goalPace, goalTarget } from "@/lib/goal-pace";
import { averageMonthlySpending } from "@/lib/spending-db";
import { GoalsClient } from "./goals-client";
import { TermDeposits } from "./term-deposits";
import { FitAmount } from "@/components/ui/fit-amount";

export const metadata = { title: pageTitle("/goals") };

export default async function GoalsPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const now = new Date();
  const [goals, wallets, deposits, monthlySpending] = await Promise.all([
    db.orm.public.Goal
      .where((g) => g.userId.eq(userId))
      .include("contributions", (tx) => tx.select("id", "amount", "note", "recordedAt", "goalWithdraw"))
      .orderBy((g) => g.createdAt.desc())
      .all(),
    getWallets(),
    db.orm.public.TermDeposit.where({ userId }).orderBy((d) => d.maturityAt.asc()).all(),
    averageMonthlySpending(userId),
  ]);

  const targetOf = (g: any) => goalTarget({ targetAmount: Number(g.targetAmount), emergencyMonths: g.emergencyMonths }, monthlySpending);
  const totalTarget = goals.reduce((sum, g) => sum + targetOf(g), 0);
  const totalSaved = goals.reduce((sum, g) => sum + Number(g.savedAmount), 0);
  const overallPercent = calcPercent(totalSaved, totalTarget);

  const formattedGoals = goals.map((g: any) => ({
    id: g.id,
    name: g.name,
    icon: g.icon ?? null,
    emergencyMonths: g.emergencyMonths ?? null,
    pace: goalPace(
      {
        savedAmount: Number(g.savedAmount),
        targetAmount: targetOf(g),
        deadline: g.deadline ? toDate(g.deadline) : null,
        contributions: ((g.contributions as any[]) || []).map((c) => ({
          amount: Number(c.amount),
          recordedAt: toDate(c.recordedAt),
          goalWithdraw: Boolean(c.goalWithdraw),
        })),
      },
      now
    ),
    targetAmount: targetOf(g),
    savedAmount: Number(g.savedAmount),
    deadline: g.deadline ? toDate(g.deadline).toISOString() : null,
    note: g.note ?? null,
    contributions: ((g.contributions as any[]) || [])
      .map((c: any) => ({
        id: c.id,
        amount: Number(c.amount),
        note: c.note ?? null,
        goalWithdraw: Boolean(c.goalWithdraw),
        recordedAt: toDate(c.recordedAt).toISOString(),
      }))
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime()),
  }));

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Page Header */}
      <PageHeader
      icon={Target}
      title={pageTitle("/goals")}
      subtitle={<>Lập kế hoạch tích lũy, trích tiền từ ví và theo dõi tiến độ hoàn thành các dự định</>}
      iconClassName="bg-gradient-to-br from-purple-500 to-violet-600"
    />

      {/* Overview Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 stagger-children">
        <div className="kpi-card" style={{ "--kpi-accent": "var(--savings)" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-purple-100 text-purple-600">
              <Target size={18} />
            </div>
            <span className="kpi-card-label min-w-0 truncate text-purple-700">Tổng mục tiêu</span>
          </div>
          <p className="kpi-card-value text-foreground min-w-0">
            <FitAmount>{formatCurrency(totalTarget)}</FitAmount>
          </p>
          <p className="kpi-card-sub">{goals.length} mục tiêu đang theo dõi</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "#059669" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-emerald-100 text-emerald-600">
              <PiggyBank size={18} />
            </div>
            <span className="kpi-card-label min-w-0 truncate text-emerald-700">Đã tích lũy</span>
          </div>
          <p className="kpi-card-value text-emerald-600 min-w-0">
            <FitAmount>{formatCurrency(totalSaved)}</FitAmount>
          </p>
          <p className="kpi-card-sub">Tiến độ tổng: {formatMetric(overallPercent)}%</p>
        </div>

        <div className="kpi-card" style={{ "--kpi-accent": "var(--brand)" } as React.CSSProperties}>
          <div className="kpi-card-header">
            <div className="kpi-card-icon bg-orange-100 text-orange-600">
              <TrendingUp size={18} />
            </div>
            <span className="kpi-card-label min-w-0 truncate text-orange-700">Tiến độ chung</span>
          </div>
          <p className="kpi-card-value text-orange-600">{formatMetric(overallPercent)}%</p>
          <div className="mt-2 h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/60">
            <div
              className="h-full bg-gradient-to-r from-purple-500 to-orange-500 rounded-full transition-all duration-700"
              style={{ width: `${Math.min(overallPercent, 100)}%` }}
            />
          </div>
        </div>
      </div>

      <GoalsClient goals={serializeData(formattedGoals)} wallets={wallets as any[]} monthlySpending={monthlySpending} />
      <TermDeposits
        wallets={(wallets as any[]).filter((w) => getWalletKind(w) !== "CREDIT").map((w) => ({ id: w.id, name: w.name }))}
        nowIso={now.toISOString()}
        deposits={(deposits as any[]).map((d) => ({
          id: d.id,
          name: d.name,
          principal: Number(d.principal),
          annualRate: Number(d.annualRate),
          termMonths: Number(d.termMonths),
          openedAt: toDate(d.openedAt).toISOString(),
          maturityAt: toDate(d.maturityAt).toISOString(),
          onMaturity: d.onMaturity,
          status: d.status,
          walletId: d.walletId ?? null,
          interestPaid: Number(d.interestPaid ?? 0),
        }))}
      />
    </div>
  );
}
