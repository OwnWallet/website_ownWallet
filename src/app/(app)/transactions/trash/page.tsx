import { redirect } from "next/navigation";
import { Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { TRASH_DAYS, purgeExpiredTrash, unpackTrash } from "@/lib/trash";
import { serializeData, toDate } from "@/lib/utils";
import { TrashList, type TrashEntry } from "./trash-list";

export const metadata = { title: "Thùng rác" };

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function TrashPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  await purgeExpiredTrash(userId);
  const rows = (await db.orm.public.TrashItem
    .select("id", "groupId", "payload", "deletedAt")
    .where({ userId })
    .orderBy((i: any) => i.deletedAt.desc())
    .all()) as any[];

  // Hai vế chuyển khoản hiện thành một mục vì luôn được khôi phục cùng nhau
  const now = new Date().getTime();
  const groups = new Map<string, TrashEntry>();
  for (const row of rows) {
    const { tx, category, walletName } = unpackTrash(row.payload);
    const deletedAt = toDate(row.deletedAt).getTime();
    const entry = groups.get(row.groupId) ?? {
      groupId: row.groupId,
      deletedAt: new Date(deletedAt).toISOString(),
      daysLeft: Math.max(0, Math.ceil((deletedAt + TRASH_DAYS * DAY_MS - now) / DAY_MS)),
      items: [],
    };
    entry.items.push(
      serializeData({
        id: tx.id,
        amount: String(tx.amount),
        type: tx.type,
        note: tx.note ?? null,
        recordedAt: tx.recordedAt,
        categoryName: category?.name ?? null,
        walletName,
      })
    );
    groups.set(row.groupId, entry);
  }

  return (
    <div className="space-y-6 animate-fade-in w-full">
      <PageHeader
        icon={Trash2}
        title="Thùng rác"
        subtitle={`Giao dịch đã xóa được giữ ${TRASH_DAYS} ngày và không tính vào số dư, báo cáo`}
        iconClassName="bg-gradient-to-br from-slate-500 to-slate-700"
      />
      <TrashList entries={[...groups.values()]} />
    </div>
  );
}
