"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { createUserApiToken } from "@/lib/api-token";
import { issueOneTimeCode } from "@/lib/one-time-code";
import { rateLimit } from "@/lib/rate-limit";
import { getTelegramBotUsername, isTelegramConfigured, sendTelegramAlertToUser } from "@/lib/telegram";
import { toDate } from "@/lib/utils";

async function requireUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export interface IntegrationsSnapshot {
  tokens: {
    id: string;
    name: string;
    createdAt: string;
    lastUsedAt: string | null;
  }[];
  telegram: {
    configured: boolean;
    botUsername: string;
    linked: boolean;
    linkedAt: string | null;
  };
  pendingInboxCount: number;
}

export async function getIntegrationsData(): Promise<IntegrationsSnapshot> {
  const userId = await requireUserId();
  const [tokens, tgLink, pendingInbox] = await Promise.all([
    db.orm.public.ApiToken
      .select("id", "name", "createdAt", "lastUsedAt")
      .where({ userId })
      .orderBy((t) => t.createdAt.desc())
      .all(),
    db.orm.public.TelegramLink.select("id", "createdAt").where({ userId }).first(),
    db.orm.public.InboxItem.select("id").where({ userId, status: "PENDING" }).all(),
  ]);

  return {
    tokens: tokens.map((t) => ({
      id: t.id,
      name: t.name,
      createdAt: toDate(t.createdAt as any).toISOString(),
      lastUsedAt: t.lastUsedAt ? toDate(t.lastUsedAt as any).toISOString() : null,
    })),
    telegram: {
      configured: isTelegramConfigured(),
      botUsername: getTelegramBotUsername(),
      linked: Boolean(tgLink),
      linkedAt: tgLink ? toDate(tgLink.createdAt as any).toISOString() : null,
    },
    pendingInboxCount: pendingInbox.length,
  };
}

export async function createApiTokenAction(name: string) {
  const userId = await requireUserId();
  const limit = rateLimit(`api-token-create:${userId}`, 10, 60 * 60_000);
  if (!limit.ok) return { error: "Bạn đã tạo quá nhiều khóa trong 1 giờ. Vui lòng thử lại sau." };

  const existingCount = (await db.orm.public.ApiToken.select("id").where({ userId }).all()).length;
  if (existingCount >= 10) {
    return { error: "Tối đa 10 khóa API hoạt động cùng lúc. Hãy thu hồi khóa cũ không dùng trước." };
  }

  try {
    const created = await createUserApiToken(userId, name);
    revalidatePath("/settings");
    return { success: true, token: created.rawToken, id: created.id, name: created.name };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Không thể tạo khóa API." };
  }
}

export async function revokeApiTokenAction(id: string) {
  const userId = await requireUserId();
  const deleted = await db.orm.public.ApiToken.where({ id, userId }).deleteAll();
  revalidatePath("/settings");
  return deleted.length > 0 ? { success: true } : { error: "Không tìm thấy khóa API." };
}

export async function generateTelegramLinkCodeAction() {
  const userId = await requireUserId();
  const limit = rateLimit(`tg-link-code:${userId}`, 10, 15 * 60_000);
  if (!limit.ok) return { error: "Vui lòng đợi vài phút trước khi tạo mã mới." };

  const { raw, expiresAt } = await issueOneTimeCode(userId, "TELEGRAM_LINK", 15 * 60_000);
  return { success: true, code: raw, expiresAt: expiresAt.toISOString() };
}

export async function unlinkTelegramAction() {
  const userId = await requireUserId();
  await db.orm.public.TelegramLink.where({ userId }).deleteAll();
  revalidatePath("/settings");
  return { success: true };
}

export async function sendTelegramTestAction() {
  const userId = await requireUserId();
  const limit = rateLimit(`tg-test:${userId}`, 5, 10 * 60_000);
  if (!limit.ok) return { error: "Gửi tin thử quá nhiều lần. Vui lòng đợi ít phút." };

  const res = await sendTelegramAlertToUser(
    userId,
    "✅ <b>OwnWallet</b> đã kết nối Telegram thành công! Bạn có thể nhắn nhanh như <code>cafe 45k</code> hoặc gõ <code>/thang</code>."
  );
  return res.ok ? { success: true } : { error: res.error ?? "Không thể gửi tin nhắn thử." };
}
