// Thùng rác giao dịch. Server-only — KHÔNG phải server action.
import { Temporal } from "temporal-polyfill";
import { db } from "@/lib/db";
import type { DebtUndo } from "@/lib/debt-sync-db";
import { deleteEvidence } from "@/lib/evidence-storage";
import { toInstant } from "@/lib/utils";

/** Số ngày giữ giao dịch đã xóa trước khi dọn */
export const TRASH_DAYS = 30;
const PURGE_LIMIT = 200;

/** Một lần bấm xóa. seq đánh số thứ tự gỡ để khôi phục theo thứ tự ngược lại. */
export interface TrashBatch {
  id: string;
  seq: number;
}

/** groupId: đơn vị khôi phục (1 giao dịch hoặc cả cặp chuyển khoản) */
export interface TrashTarget {
  batch: TrashBatch;
  groupId: string;
}

export function newTrashBatch(): TrashBatch {
  return { id: crypto.randomUUID(), seq: 0 };
}

export interface TrashPayload {
  v: 1;
  seq: number;
  /** Dòng Transaction gốc, trừ evidenceUrl và updatedAt */
  tx: any;
  category: { name: string; type: string; color: string; icon: string | null } | null;
  walletName: string | null;
  goalDelta: number | null;
  debtUndo: DebtUndo[];
  investLogIds: string[];
  installmentFee: { id: string; feeAmount: string } | null;
  /** Tên nhãn; mục cũ trong thùng rác không có trường này */
  labels?: string[];
}

/** Thời điểm (Temporal.Instant) được đánh dấu để dựng lại đúng kiểu, không mất độ chính xác */
export function packTrash(payload: TrashPayload): string {
  const walk = (v: any): any => {
    if (v === null || v === undefined) return null;
    if (typeof v.epochMilliseconds === "number") return { $instant: v.toString() };
    if (v instanceof Date) return { $instant: v.toISOString() };
    if (Array.isArray(v)) return v.map(walk);
    if (typeof v === "bigint") return v.toString();
    if (typeof v === "object") {
      const proto = Object.getPrototypeOf(v);
      // Lớp số thập phân → chuỗi, giữ nguyên độ chính xác
      if (proto !== Object.prototype && proto !== null) return String(v);
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return JSON.stringify(walk(payload));
}

export function unpackTrash(json: string): TrashPayload {
  const payload = JSON.parse(json, (_key, v) =>
    v && typeof v === "object" && typeof v.$instant === "string" ? Temporal.Instant.from(v.$instant) : v
  );
  if (payload?.v !== 1 || !payload.tx?.id) throw new Error("Dữ liệu thùng rác không đọc được");
  return payload;
}

/**
 * Xóa vĩnh viễn các mục (và ảnh của chúng). Mỗi mục được "giành" bằng DELETE nguyên tử nên không thể
 * vừa bị dọn vừa được khôi phục; ảnh chỉ xóa sau khi chắc chắn mục đã rời thùng rác.
 */
export async function purgeTrashItems(userId: string, items: { id: string; evidenceUrl: string | null }[]): Promise<number> {
  const evidence: (string | null)[] = [];
  let count = 0;
  for (const item of items) {
    if ((await db.orm.public.TrashItem.where({ id: item.id, userId }).deleteAndCount()) !== 1) continue;
    evidence.push(item.evidenceUrl);
    count++;
  }
  await deleteEvidence(userId, evidence);
  return count;
}

/** Dọn mục quá hạn — chạy khi người dùng xóa giao dịch hoặc mở thùng rác. Không ném lỗi. */
export async function purgeExpiredTrash(userId: string): Promise<void> {
  try {
    const cutoff = toInstant(new Date(Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000));
    const expired = (await db.orm.public.TrashItem
      .select("id", "evidenceUrl")
      .where({ userId })
      .where((i: any) => i.deletedAt.lt(cutoff))
      .limit(PURGE_LIMIT)
      .all()) as { id: string; evidenceUrl: string | null }[];
    if (expired.length > 0) await purgeTrashItems(userId, expired);
  } catch (err) {
    console.error("[trash] Không dọn được mục quá hạn:", (err as Error)?.message);
  }
}
