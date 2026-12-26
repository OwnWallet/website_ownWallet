import Link from "next/link";
import { redirect } from "next/navigation";
import { Inbox, Settings } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { pageTitle } from "@/lib/navigation";
import { toDate } from "@/lib/utils";
import { InboxClient, type InboxRow } from "./inbox-client";

export const metadata = {
  title: pageTitle("/inbox"),
  description: "Duyệt giao dịch tự động từ Webhook ngân hàng, iOS Shortcuts và Telegram Bot",
};

export default async function InboxPage() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) redirect("/login");

  const [pendingRaw, processedRaw, categories, wallets] = await Promise.all([
    db.orm.public.InboxItem
      .where({ userId, status: "PENDING" })
      .orderBy((i) => i.recordedAt.desc())
      .limit(100)
      .all(),
    db.orm.public.InboxItem
      .where((i) => i.userId.eq(userId))
      .where((i) => i.status.neq("PENDING"))
      .orderBy((i) => i.createdAt.desc())
      .limit(30)
      .all(),
    db.orm.public.Category
      .select("id", "name", "type", "icon")
      .where({ userId, isHidden: false })
      .orderBy((c) => c.name.asc())
      .all(),
    db.orm.public.Wallet
      .select("id", "name", "type")
      .where({ userId })
      .orderBy((w) => w.createdAt.asc())
      .all(),
  ]);

  const toRow = (r: any): InboxRow => ({
    id: r.id,
    source: r.source,
    rawText: r.rawText,
    amount: Number(r.amount),
    type: r.type,
    note: r.note ?? "",
    categoryId: r.categoryId ?? "",
    walletId: r.walletId ?? "",
    status: r.status,
    recordedAt: toDate(r.recordedAt).toISOString(),
  });

  return (
    <div className="space-y-6 animate-fade-in w-full pb-12">
      <PageHeader
        icon={Inbox}
        title={pageTitle("/inbox")}
        subtitle="Giao dịch gửi vào từ Webhook ngân hàng, iOS Shortcuts hoặc Telegram Bot chờ bạn xác nhận 1 chạm"
        actions={
          <Link href="/settings" className="btn-secondary py-2 px-3.5 text-xs inline-flex items-center gap-1.5">
            <Settings size={14} /> Cấu hình Webhook &amp; Telegram
          </Link>
        }
      />

      <InboxClient
        initialPending={pendingRaw.map(toRow)}
        initialProcessed={processedRaw.map(toRow)}
        categories={categories}
        wallets={wallets}
      />
    </div>
  );
}
