import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Banknote, Plus } from "lucide-react";
import { getCashFlowSources } from "@/actions/cash-flow";
import { getCashFlowData } from "@/actions/income";
import { getSubscriptionsPageData } from "@/actions/subscriptions";
import { LinkTabs } from "@/components/layout/link-tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { auth } from "@/lib/auth";
import { pageTitle, withSharedFilters } from "@/lib/navigation";
import { buildRecurringItems, loadRecurringPatterns } from "@/lib/recurring-db";
import { getCashForecast } from "@/lib/cash-forecast-db";
import { toVNDateInputValue } from "@/lib/utils";
import { ForecastPanel } from "../subscriptions/ForecastPanel";
import { SubscriptionsClient } from "../subscriptions/SubscriptionsClient";
import type { SubscriptionRow } from "../subscriptions/types";
import { CashFlowManager } from "./cash-flow-manager";
import { CalendarTab } from "./calendar-tab";
import { ProjectionPanel } from "./projection-panel";
import { OverviewTab } from "./overview-tab";
import { RecurringSuggestions, type RecurringItem } from "./recurring-suggestions";

export const metadata = {
  title: pageTitle("/income"),
  description: "Thu nhập định kỳ, chi phí cố định, gói đăng ký, lịch thu chi và dự báo số dư",
};

const TABS = [
  { key: "overview", label: "Tổng quan" },
  { key: "income", label: "Thu nhập định kỳ" },
  { key: "costs", label: "Chi phí cố định & Gói đăng ký" },
  { key: "calendar", label: "Lịch" },
  { key: "forecast", label: "Dự báo" },
] as const;

type TabKey = (typeof TABS)[number]["key"];

/** Phát hiện khoản lặp lại là tính năng phụ — lỗi không làm hỏng trang */
async function loadRecurring(userId: string, sourcesData: Awaited<ReturnType<typeof getCashFlowSources>>): Promise<RecurringItem[]> {
  try {
    const patterns = await loadRecurringPatterns(userId);
    const categoryNameById = new Map<string, string>((sourcesData.categories as any[]).map((c) => [c.id, c.name]));
    return buildRecurringItems(patterns, sourcesData.sources as any[], categoryNameById);
  } catch (err) {
    console.error("Failed to detect recurring transactions:", err);
    return [];
  }
}

/** Mỗi tab chỉ tải dữ liệu của mình */
async function renderTab(tab: TabKey, userId: string): Promise<ReactNode> {
  if (tab === "forecast") {
    const [{ forecast }, cash] = await Promise.all([getSubscriptionsPageData(), getCashForecast(userId)]);
    return (
      <div className="space-y-6">
        <ProjectionPanel forecast={cash} />
        <ForecastPanel forecast={forecast} />
      </div>
    );
  }

  if (tab === "calendar") {
    const { events } = await getCashForecast(userId);
    return <CalendarTab events={events} today={toVNDateInputValue()} />;
  }

  if (tab === "costs") {
    const [sourcesData, subs] = await Promise.all([getCashFlowSources(), getSubscriptionsPageData()]);
    const recurring = await loadRecurring(userId, sourcesData);
    return (
      <div className="space-y-8">
        <SubscriptionsClient
          subscriptions={subs.subscriptions as SubscriptionRow[]}
          wallets={subs.wallets}
          categories={subs.categories}
          usdToVndRate={subs.usdToVndRate}
          nowIso={new Date().toISOString()}
        />
        <CashFlowManager key="bills" sourcesData={sourcesData} view="bills" />
        <RecurringSuggestions items={recurring.filter((i) => i.type === "EXPENSE")} />
      </div>
    );
  }

  if (tab === "income") {
    const sourcesData = await getCashFlowSources();
    const recurring = await loadRecurring(userId, sourcesData);
    return (
      <div className="space-y-4">
        <CashFlowManager key="income" sourcesData={sourcesData} view="income" />
        <RecurringSuggestions items={recurring.filter((i) => i.type === "INCOME")} />
      </div>
    );
  }

  const [data, sourcesData] = await Promise.all([getCashFlowData(), getCashFlowSources()]);
  return <OverviewTab data={data} sourcesData={sourcesData} recurringItems={await loadRecurring(userId, sourcesData)} />;
}

export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const params = await searchParams;
  const tab: TabKey = TABS.find((t) => t.key === params.tab)?.key ?? "overview";
  const filters = {
    get: (name: string) => {
      const value = params[name];
      return typeof value === "string" ? value : null;
    },
  };

  const content = await renderTab(tab, session.user.id);

  return (
    <div className="space-y-6 animate-fade-in w-full pb-12">
      <PageHeader
        icon={Banknote}
        title={pageTitle("/income")}
        subtitle="Lương, cổ tức, hóa đơn cố định, lịch thu chi và dự báo số dư"
        iconClassName="bg-gradient-to-br from-emerald-500 to-teal-600"
        actions={
          <Link
            href="/transactions/new"
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-primary hover:bg-primary/90 text-primary-foreground transition-colors shadow-sm flex items-center gap-1.5"
          >
            <Plus size={14} aria-hidden="true" /> Ghi thu / chi
          </Link>
        }
      />

      <LinkTabs
        label="Phần của trang Dòng tiền"
        active={tab}
        tabs={TABS.map((t) => ({ ...t, href: withSharedFilters(t.key === "overview" ? "/income" : `/income?tab=${t.key}`, filters) }))}
      />

      {content}
    </div>
  );
}
