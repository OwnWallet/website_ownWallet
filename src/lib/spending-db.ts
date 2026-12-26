// Mức chi trung bình mỗi tháng. Server-only — người gọi phải tự xác thực userId.
import { db } from "@/lib/db";
import { isRealFlow } from "@/lib/finance";
import { addMoney, sumMoney } from "@/lib/money";
import { vnMonthStart, vnYearMonth } from "@/lib/subscriptions";
import { getVNDateParts, toInstant } from "@/lib/utils";

/** Trung bình các tháng có chi tiêu trong 3 tháng đủ gần nhất; 0 khi chưa có dữ liệu */
export async function averageMonthlySpending(userId: string, now = new Date()): Promise<number> {
  const { year, month } = vnYearMonth(now);
  const [txs, categories] = (await Promise.all([
    db.orm.public.Transaction
      .select("amount", "type", "recordedAt", "note", "categoryId")
      .where({ userId, type: "EXPENSE" })
      .where((t) => t.recordedAt.gte(toInstant(vnMonthStart(year, month - 3))))
      .where((t) => t.recordedAt.lt(toInstant(vnMonthStart(year, month))))
      .all(),
    db.orm.public.Category.select("id", "type").where({ userId }).all(),
  ])) as [any[], any[]];
  const typeOf = new Map(categories.map((c) => [c.id, c.type as string]));
  const byMonth = new Map<number, number>();
  for (const t of txs) {
    if (!isRealFlow(t, typeOf.get(t.categoryId))) continue;
    const m = getVNDateParts(t.recordedAt).month;
    byMonth.set(m, addMoney(byMonth.get(m) ?? 0, t.amount));
  }
  return byMonth.size === 0 ? 0 : Math.round(sumMoney([...byMonth.values()]) / byMonth.size);
}
