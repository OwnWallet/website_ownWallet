"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { approveInboxItem, enqueueInboxItem, type ApproveInboxPatch } from "@/lib/inbox-db";
import { parseInboxMessage } from "@/lib/inbox-parser";
import { safeErrorMessage } from "@/lib/optimistic-update";

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

function revalidateFinance() {
  for (const p of ["/inbox", "/transactions", "/dashboard", "/wallets", "/budget", "/reports"]) {
    revalidatePath(p);
  }
}

export async function approveInboxAction(id: string, patch?: ApproveInboxPatch) {
  const userId = await requireUserId();
  try {
    const res = await approveInboxItem(userId, id, patch);
    revalidateFinance();
    return { success: true, transactionId: res.transactionId };
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể duyệt giao dịch.") };
  }
}

export async function approveAllInboxAction() {
  const userId = await requireUserId();
  const pending = (await db.orm.public.InboxItem
    .select("id", "categoryId")
    .where({ userId, status: "PENDING" })
    .orderBy((i) => i.recordedAt.asc())
    .limit(100)
    .all()) as { id: string; categoryId: string | null }[];

  let approved = 0;
  let skipped = 0;
  for (const item of pending) {
    if (!item.categoryId) {
      skipped++;
      continue;
    }
    try {
      await approveInboxItem(userId, item.id);
      approved++;
    } catch {
      skipped++;
    }
  }

  revalidateFinance();
  return { success: true, approved, skipped };
}

export async function dismissInboxAction(id: string) {
  const userId = await requireUserId();
  const updated = await db.orm.public.InboxItem
    .where({ id, userId, status: "PENDING" })
    .updateAndCount({ status: "DISMISSED" });
  revalidatePath("/inbox");
  return updated === 1 ? { success: true } : { error: "Không tìm thấy mục chờ duyệt." };
}

export async function clearProcessedInboxAction() {
  const userId = await requireUserId();
  const done = await db.orm.public.InboxItem.where({ userId, status: "DONE" }).deleteAll();
  const dismissed = await db.orm.public.InboxItem.where({ userId, status: "DISMISSED" }).deleteAll();
  revalidatePath("/inbox");
  return { success: true, removed: done.length + dismissed.length };
}

const OfflineSchema = z.array(z.object({ id: z.string().uuid(), text: z.string().trim().min(1).max(300), at: z.iso.datetime() })).max(200);

/** Đưa các khoản ghi lúc mất mạng vào hộp thư. Gửi lại cùng id không tạo khoản trùng. */
export async function syncOfflineItems(raw: unknown): Promise<{ done: string[]; unread: { id: string; text: string }[] }> {
  const userId = await requireUserId();
  const items = OfflineSchema.parse(raw);
  const done: string[] = [];
  const unread: { id: string; text: string }[] = [];
  for (const item of items) {
    const parsed = parseInboxMessage(item.text, { source: "OFFLINE", now: new Date(item.at), ref: item.id });
    if (!parsed) {
      unread.push({ id: item.id, text: item.text });
      continue;
    }
    const { amount, type, note, recordedAt, dedupeKey, accountHint, bankHint } = parsed;
    await enqueueInboxItem(userId, { source: "OFFLINE", rawText: item.text, amount, type, note, recordedAt, dedupeKey, accountHint, bankHint });
    done.push(item.id);
  }
  if (done.length > 0) revalidatePath("/inbox");
  return { done, unread };
}
