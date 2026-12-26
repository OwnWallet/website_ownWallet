"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ActionError, lockUser, safeErrorMessage } from "@/lib/optimistic-update";
import { purgeTrashItems, unpackTrash } from "@/lib/trash";
import { restoreTxWithEffects } from "@/lib/tx-effects";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

const validId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

async function restore(filter: { batchId: string } | { groupId: string }) {
  const userId = await getUserId();
  let count = 0;
  const warnings = new Set<string>();
  try {
    await db.transaction(async (t: any) => {
      await lockUser(t, userId);
      const items = (await t.orm.public.TrashItem
        .where({ ...filter, userId })
        .all()) as any[];
      // Ngược thứ tự lúc xóa: các giao dịch cùng một khoản nợ mới dựng lại đúng số
      const ordered = items.map((item) => ({ item, payload: unpackTrash(item.payload) })).sort((a, b) => b.payload.seq - a.payload.seq);
      for (const { item, payload } of ordered) {
        // Lấy ra khỏi thùng rác trước: bấm khôi phục 2 lần không tạo 2 giao dịch
        if ((await t.orm.public.TrashItem.where({ id: item.id, userId }).deleteAndCount()) !== 1) continue;
        const lost = await restoreTxWithEffects(t, payload, item.evidenceUrl ?? null, userId);
        lost.forEach((w) => warnings.add(w));
        count++;
      }
      if (count === 0) throw new ActionError("Mục này không còn trong thùng rác.");
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể khôi phục giao dịch") };
  }
  revalidatePath("/", "layout");
  return { success: true as const, count, warning: warnings.size ? `Đã khôi phục, nhưng ${[...warnings].join("; ")}.` : null };
}

/** Hoàn tác cả một lần bấm xóa */
export async function undoDelete(batchId: string) {
  if (!validId(batchId)) return { error: "Yêu cầu không hợp lệ" };
  return restore({ batchId });
}

/** Khôi phục một mục (giao dịch, hoặc cả 2 vế chuyển khoản) */
export async function restoreTrashGroup(groupId: string) {
  if (!validId(groupId)) return { error: "Yêu cầu không hợp lệ" };
  return restore({ groupId });
}

/** Xóa vĩnh viễn một mục, hoặc toàn bộ thùng rác khi không truyền groupId */
export async function purgeTrash(groupId?: string) {
  const userId = await getUserId();
  if (groupId !== undefined && !validId(groupId)) return { error: "Yêu cầu không hợp lệ" };
  try {
    const items = (await db.orm.public.TrashItem
      .select("id", "evidenceUrl")
      .where(groupId === undefined ? { userId } : { userId, groupId })
      .all()) as { id: string; evidenceUrl: string | null }[];
    const count = await purgeTrashItems(userId, items);
    revalidatePath("/transactions/trash");
    return { success: true as const, count };
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa vĩnh viễn") };
  }
}
