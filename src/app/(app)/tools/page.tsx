import { Calculator } from "lucide-react";
import { redirect } from "next/navigation";
import { LinkTabs } from "@/components/layout/link-tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { auth } from "@/lib/auth";
import { getCashForecast } from "@/lib/cash-forecast-db";
import { sumMoney } from "@/lib/money";
import { pageTitle } from "@/lib/navigation";
import { averageMonthlySpending } from "@/lib/spending-db";
import { getVNDateParts } from "@/lib/utils";
import { CompoundTool, FreedomTool } from "./growth-tools";
import { CompareTool, LoanTool } from "./loan-tools";
import { SalaryTool } from "./salary-tool";
import { WhatIfTool } from "./what-if-tool";

export const metadata = { title: pageTitle("/tools"), description: "Thử kế hoạch tài chính, lãi kép, vay trả góp và lương gross net" };

const TABS = [
  { key: "whatif", label: "Thử kế hoạch", href: "/tools" },
  { key: "compound", label: "Lãi kép", href: "/tools?tab=compound" },
  { key: "freedom", label: "Nghỉ hưu sớm", href: "/tools?tab=freedom" },
  { key: "loan", label: "Vay trả góp", href: "/tools?tab=loan" },
  { key: "salary", label: "Lương gross, net", href: "/tools?tab=salary" },
  { key: "compare", label: "Gửi, đầu tư hay trả nợ", href: "/tools?tab=compare" },
];

export default async function ToolsPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;
  const params = await searchParams;
  const tab = TABS.find((t) => t.key === params.tab)?.key ?? "whatif";

  let content;
  if (tab === "whatif") {
    const forecast = await getCashForecast(userId);
    const income = sumMoney(forecast.events.filter((e) => e.kind === "INCOME").map((e) => e.amount)) / 12;
    content = (
      <WhatIfTool data={{ points: forecast.projection.points, monthlyIncome: Math.round(income), monthlySpending: Math.round((forecast.dailySpending * 365) / 12) }} />
    );
  } else if (tab === "compound") content = <CompoundTool />;
  else if (tab === "freedom") content = <FreedomTool spending={await averageMonthlySpending(userId)} />;
  else if (tab === "loan") content = <LoanTool />;
  else if (tab === "salary") content = <SalaryTool year={getVNDateParts(new Date()).year} />;
  else content = <CompareTool />;

  return (
    <div className="space-y-6 animate-fade-in w-full pb-12">
      <PageHeader icon={Calculator} title={pageTitle("/tools")} subtitle="Tính thử trước khi quyết định. Không có gì ở đây được ghi vào sổ." />
      <LinkTabs label="Công cụ" tabs={TABS} active={tab} />
      {content}
    </div>
  );
}
