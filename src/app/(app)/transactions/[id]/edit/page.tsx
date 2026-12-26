import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { evidenceViewPath } from "@/lib/evidence";
import { tagsByTransaction } from "@/lib/tags-db";
import { serializeData } from "@/lib/utils";
import { notFound, redirect } from "next/navigation";
import { EditTransactionForm } from "./edit-form";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EditTransactionPage({ params }: Props) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const { id } = await params;

  const [transaction, categories, goals, rawWallets, { tags, byTx }] = await Promise.all([
    db.orm.public.Transaction
      .where({ id, userId })
      .first(),
    db.orm.public.Category
      .where({ userId })
      .orderBy((c) => c.name.asc())
      .all(),
    db.orm.public.Goal
      .where({ userId })
      .orderBy((g) => g.name.asc())
      .all(),
    db.orm.public.Wallet
      .where({ userId })
      .orderBy((w) => w.createdAt.asc())
      .all(),
    tagsByTransaction(userId),
  ]);

  if (!transaction) {
    notFound();
  }

  return (
    <EditTransactionForm
      transaction={serializeData({
        ...transaction,
        // Không gửi ảnh / khóa lưu trữ xuống trình duyệt, chỉ gửi đường dẫn xem ảnh
        evidenceUrl: transaction.evidenceUrl ? evidenceViewPath(transaction.id) : null,
      })}
      // Danh mục đã ẩn chỉ hiện khi giao dịch này đang dùng nó
      categories={serializeData((categories as any[]).filter((c) => !c.isHidden || c.id === transaction.categoryId))}
      labels={(byTx.get(id) ?? []).map((t) => t.name)}
      labelNames={tags.map((t) => t.name)}
      goals={serializeData(goals)}
      wallets={serializeData(rawWallets)}
    />
  );
}
