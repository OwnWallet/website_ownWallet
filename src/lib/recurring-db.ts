// Nạp & phát hiện giao dịch định kỳ của người dùng (server-only, KHÔNG phải server action).
import { cache } from "react";
import { db } from "@/lib/db";
import { toDate, toInstant } from "@/lib/utils";
import { detectRecurring, daysUntil, isPatternTracked, type RecurringPattern, type TrackedSourceLike } from "@/lib/recurring-detector";

/** Đủ dài để thấy chu kỳ quý (≥ 3 lần) nhưng vẫn giới hạn truy vấn */
const LOOKBACK_DAYS = 400;

async function load(userId: string): Promise<RecurringPattern[]> {
  const since = toInstant(new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000));
  const rows = (await db.orm.public.Transaction
    .select("id", "note", "type", "amount", "recordedAt", "categoryId", "walletId")
    .where({ userId })
    .where((t: any) => t.recordedAt.gte(since))
    .all()) as any[];

  return detectRecurring(
    rows.map((r) => ({
      id: r.id,
      note: r.note,
      type: r.type,
      amount: Number(r.amount),
      date: toDate(r.recordedAt),
      categoryId: r.categoryId,
      walletId: r.walletId,
    }))
  );
}

/** Dùng chung trong 1 request (dashboard + các component con) */
export const loadRecurringPatterns = cache(load);

/** Dạng gửi xuống client (Date → ISO string) */
export type RecurringPatternDTO = Omit<RecurringPattern, "lastDate" | "nextExpectedDate"> & {
  lastDate: string;
  nextExpectedDate: string;
};

export function toRecurringDTO(p: RecurringPattern): RecurringPatternDTO {
  return { ...p, lastDate: p.lastDate.toISOString(), nextExpectedDate: p.nextExpectedDate.toISOString() };
}

/** Chuẩn bị danh sách hiển thị: kèm trạng thái đã theo dõi, tên danh mục, số ngày còn lại */
export function buildRecurringItems(
  patterns: RecurringPattern[],
  sources: TrackedSourceLike[],
  categoryNameById: Map<string, string>,
  now: Date = new Date()
) {
  return patterns.map((p) => ({
    ...toRecurringDTO(p),
    tracked: isPatternTracked(p, sources),
    categoryName: p.categoryId ? categoryNameById.get(p.categoryId) ?? null : null,
    daysUntil: daysUntil(p.nextExpectedDate, now),
  }));
}
