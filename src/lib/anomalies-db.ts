// Khoản chi bất thường của một người dùng. Server-only — người gọi phải tự xác thực userId.
import { findAnomalies } from "@/lib/anomalies";
import { parseTransactionNote } from "@/lib/constants";
import { db } from "@/lib/db";
import { isRealFlow } from "@/lib/finance";
import type { Notice } from "@/lib/notifications";
import { vnMonthStart, vnYearMonth } from "@/lib/subscriptions";
import { formatCurrency, toInstant, toVNDateInputValue } from "@/lib/utils";

export async function getAnomalyNotices(userId: string, now = new Date()): Promise<Notice[]> {
  const { year, month } = vnYearMonth(now);
  const [rows, categories] = (await Promise.all([
    db.orm.public.Transaction
      .select("id", "amount", "type", "note", "categoryId", "walletId", "recordedAt")
      .where({ userId, type: "EXPENSE" })
      .where((t) => t.recordedAt.gte(toInstant(vnMonthStart(year, month - 3))))
      .all(),
    db.orm.public.Category.select("id", "name", "type").where({ userId }).all(),
  ])) as [any[], any[]];
  const category = new Map(categories.map((c) => [c.id, c as { name: string; type: string }]));
  const found = findAnomalies(
    rows
      .filter((t) => isRealFlow(t, category.get(t.categoryId)?.type))
      .map((t) => ({ id: t.id, amount: Number(t.amount), note: t.note ?? "", categoryId: t.categoryId, walletId: t.walletId ?? null, day: toVNDateInputValue(t.recordedAt) })),
    toVNDateInputValue(now)
  );
  const nameOf = (id: string) => category.get(id)?.name ?? "Khác";
  return found.slice(0, 5).map((a): Notice => {
    if (a.kind === "SPIKE") {
      return { id: `spike-${a.id}`, level: "info", title: `${nameOf(a.categoryId)} tăng mạnh`, detail: `Tháng này ${formatCurrency(a.spent)}, thường ${formatCurrency(a.average)}`, href: `/transactions?cat=${encodeURIComponent(a.categoryId)}` };
    }
    const label = parseTransactionNote(a.tx.note, nameOf(a.tx.categoryId)).description || nameOf(a.tx.categoryId);
    return a.kind === "DUPLICATE"
      ? { id: `dup-${a.id}`, level: "info", title: "Có thể ghi trùng", detail: `${label} ${formatCurrency(a.tx.amount)}`, href: `/transactions/${a.id}/edit` }
      : { id: `big-${a.id}`, level: "info", title: "Khoản chi lớn khác thường", detail: `${label} ${formatCurrency(a.tx.amount)}, thường khoảng ${formatCurrency(a.typical)}`, href: `/transactions/${a.id}/edit` };
  });
}
