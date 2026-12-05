// Nạp mô hình phân loại từ lịch sử giao dịch của người dùng (server-only, KHÔNG phải server action).
import { db } from "@/lib/db";
import { buildHistoryModel, type HistoryModel } from "@/lib/history-classifier";

/** Số giao dịch gần nhất dùng để học — đủ phản ánh thói quen, giữ truy vấn nhẹ */
const HISTORY_LIMIT = 3000;

export async function loadHistoryModel(userId: string): Promise<HistoryModel> {
  const rows = (await db.orm.public.Transaction
    .select("note", "type", "categoryId")
    .where({ userId })
    .orderBy((t: any) => t.recordedAt.desc())
    .limit(HISTORY_LIMIT)
    .all()) as { note: string | null; type: string; categoryId: string | null }[];
  return buildHistoryModel(rows);
}
