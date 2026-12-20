import { redirect } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { auth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { getSubscriptionsPageData } from "@/actions/subscriptions";
import { SubscriptionsClient } from "./SubscriptionsClient";
import type { SubscriptionRow } from "./types";

export const metadata = {
  title: pageTitle("/subscriptions"),
  description: "Theo dõi gói đăng ký (AI, SaaS, giải trí), chi phí cố định, thời hạn trả và dự tính chi phí tháng sau",
};

export default async function SubscriptionsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  let data: Awaited<ReturnType<typeof getSubscriptionsPageData>>;
  try {
    data = await getSubscriptionsPageData();
  } catch (error) {
    console.error("Failed to load subscriptions:", error);
    return (
      <div className="empty-state py-12">
        <span className="empty-state-icon text-3xl">⚠️</span>
        <p className="empty-state-title text-rose-600 font-bold mt-2">
          Không thể tải danh sách gói đăng ký. Vui lòng thử lại sau.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in w-full pb-12">
      <PageHeader
        icon={CalendarClock}
        title={pageTitle("/subscriptions")}
        subtitle="Gói AI & phần mềm, giải trí, hóa đơn cố định — nhắc hạn trả, quy đổi USD và dự tính chi phí tháng sau"
        iconClassName="bg-gradient-to-br from-violet-500 to-indigo-600"
      />
      <SubscriptionsClient
        subscriptions={data.subscriptions as SubscriptionRow[]}
        wallets={data.wallets}
        categories={data.categories}
        usdToVndRate={data.usdToVndRate}
        forecast={data.forecast}
        nowIso={new Date().toISOString()}
      />
    </div>
  );
}
