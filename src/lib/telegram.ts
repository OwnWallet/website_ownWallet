import { timingSafeEqual } from "crypto";
import { db } from "@/lib/db";

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim());
}

export function getTelegramBotUsername(): string {
  return (process.env.TELEGRAM_BOT_USERNAME?.trim() || "").replace(/^@/, "");
}

/** Xác thực header X-Telegram-Bot-Api-Secret-Token bằng so sánh hằng thời gian */
export function verifyTelegramWebhookSecret(headers: Headers): boolean {
  const expected = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const actual = headers.get("x-telegram-bot-api-secret-token")?.trim();
  if (!expected || !actual) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Gửi tin nhắn tới một chatId qua Telegram Bot API */
export async function sendTelegramMessage(
  chatId: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) return { ok: false, error: "Máy chủ chưa cấu hình TELEGRAM_BOT_TOKEN." };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(8_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[telegram] sendMessage failed:", res.status, body.slice(0, 200));
      return { ok: false, error: "Telegram từ chối gửi tin nhắn. Kiểm tra lại BOT_TOKEN hoặc liên kết chat." };
    }
    return { ok: true };
  } catch (err) {
    console.error("[telegram] sendMessage error:", (err as Error)?.message);
    return { ok: false, error: "Không thể kết nối tới Telegram API." };
  }
}

/** Gửi cảnh báo/thông báo tới Telegram của user nếu đã liên kết */
export async function sendTelegramAlertToUser(userId: string, htmlText: string): Promise<{ ok: boolean; error?: string }> {
  const link = (await db.orm.public.TelegramLink.where({ userId }).first()) as { chatId: string } | null;
  if (!link) return { ok: false, error: "Tài khoản chưa liên kết Telegram." };
  return sendTelegramMessage(link.chatId, htmlText);
}
