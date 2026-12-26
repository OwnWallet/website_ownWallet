import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatCurrency, getVNDateParts, serializeData } from "@/lib/utils";
import { DebtActions } from "./debt-actions";
import { DebtListClient } from "./debt-list-client";
import { DebtSyncModal } from "./debt-sync-modal";
import { DebtCalculatorModal } from "./debt-calculator-modal";
import { HandCoins, TrendingDown, TrendingUp } from "lucide-react";
import { getWallets } from "@/actions/wallets";
import { LinkTabs } from "@/components/layout/link-tabs";
import { FitAmount } from "@/components/ui/fit-amount";
import { balancesByPerson, personKey, remaining } from "@/lib/counterparty";
import { getWalletKind } from "@/lib/credit-card";
import type { PlanDebt } from "@/lib/debt-plan";
import { calculateDebtAmortization, parseDebtMetadata } from "@/lib/debt-schedule";
import { sumMoney } from "@/lib/money";
import { GroupSplitButton } from "./group-split-dialog";
import { PeoplePanel } from "./people-panel";
import { PlanPanel } from "./plan-panel";

export const metadata = { title: pageTitle("/debts") };

const TABS = [
  { key: "list", label: "Khoản nợ", href: "/debts" },
  { key: "people", label: "Theo người", href: "/debts?tab=people" },
  { key: "plan", label: "Kế hoạch trả nợ", href: "/debts?tab=plan" },
];

/** Lãi suất và mức trả hằng tháng lấy từ lịch trả nợ của khoản đó */
function toPlanDebt(d: any): PlanDebt {
  const { schedule } = parseDebtMetadata(d.note);
  const rate = schedule?.hasInterest ? schedule.rate ?? 0 : 0;
  const balance = remaining(d);
  const minimum = schedule?.isMonthly
    ? calculateDebtAmortization(Number(d.amount), rate, schedule.rateType ?? "year", schedule.months ?? 12, schedule.method ?? "annuity").monthlyPayment
    : 0;
  return { id: d.id, person: d.person, balance, annualRate: schedule?.rateType === "month" ? rate * 12 : rate, minimum: Math.round(minimum) };
}

export default async function DebtsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;

  const params = await searchParams;
  const tab = TABS.find((t) => t.key === params.tab)?.key ?? "list";
  const [debts, wallets, categories, counterparties] = await Promise.all([
    db.orm.public.Debt
      .where((d) => d.userId.eq(userId))
      .orderBy((d) => d.createdAt.desc())
      .all(),
    getWallets(),
    db.orm.public.Category.where({ userId, type: "EXPENSE", isHidden: false }).orderBy((c) => c.name.asc()).all(),
    db.orm.public.Counterparty.where({ userId }).all(),
  ]);

  const plainDebts = serializeData<any[]>(debts);
  const owes = plainDebts.filter((d: any) => d.direction === "OWE");
  const oweds = plainDebts.filter((d: any) => d.direction === "OWED");

  // Chỉ đếm khoản chưa hoàn tất để hiển thị đúng số lượng
  const openOwes = owes.filter((d: any) => d.status !== "PAID");
  const openOweds = oweds.filter((d: any) => d.status !== "PAID");

  const totalOwe = sumMoney(openOwes.map(remaining));
  const totalOwed = sumMoney(openOweds.map(remaining));
  const people = balancesByPerson([...openOwes, ...openOweds]);
  const today = getVNDateParts(new Date());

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
            <GroupSplitButton
              wallets={wallets.map((w: any) => ({ id: w.id, name: w.name }))}
              categories={categories.map((c) => ({ id: c.id, name: c.name, icon: c.icon }))}
              people={[...new Set(plainDebts.map((d) => String(d.person).trim()))]}
            />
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

      <LinkTabs label="Phần của trang Sổ nợ" tabs={TABS} active={tab} />

      {tab === "people" && (
        <PeoplePanel
          people={people.map((p) => {
            const bank = counterparties.find((c) => personKey(c.name) === p.key);
            return { ...p, bankBin: bank?.bankBin ?? "", accountNumber: bank?.accountNumber ?? "" };
          })}
          accounts={wallets
            .filter((w: any) => getWalletKind(w) === "BANK")
            .map((w: any) => ({ id: w.id, name: w.name, bankName: w.bankName, accountNumber: w.accountNumber }))}
          ownerName={session.user?.name ?? "Toi"}
        />
      )}
      {tab === "plan" && <PlanPanel debts={openOwes.map(toPlanDebt)} year={today.year} month={today.month} />}
      {tab === "list" && (
        <>
          <DebtActions existingDebts={plainDebts} wallets={wallets} />
          <DebtListClient owes={owes} oweds={oweds} wallets={wallets} />
        </>
      )}
    </div>
  );
}
