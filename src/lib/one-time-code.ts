import { createHash, randomBytes } from "crypto";
import { db } from "@/lib/db";
import { toDate, toInstant } from "@/lib/utils";

export type OneTimePurpose = "PASSWORD_RESET" | "TELEGRAM_LINK";

export function hashOneTimeCode(raw: string): string {
  return createHash("sha256").update(`otc:${raw.trim()}`).digest("hex");
}

/** Tạo mã ngẫu nhiên an toàn: URL-safe token dài cho reset mật khẩu, hoặc mã ngắn dễ gõ cho Telegram */
export function generateOneTimeCode(purpose: OneTimePurpose): string {
  if (purpose === "TELEGRAM_LINK") {
    // 8 ký tự dễ gõ / copy (bỏ I, O, 0, 1 tránh nhầm)
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = randomBytes(8);
    let out = "";
    for (let i = 0; i < 8; i++) out += alphabet[bytes[i] % alphabet.length];
    return out;
  }
  return randomBytes(32).toString("base64url");
}

/** Tạo mã dùng một lần, thu hồi các mã cũ chưa dùng cùng mục đích của user */
export async function issueOneTimeCode(userId: string, purpose: OneTimePurpose, ttlMs: number): Promise<{ raw: string; expiresAt: Date }> {
  const raw = generateOneTimeCode(purpose);
  const codeHash = hashOneTimeCode(raw);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  await db.transaction(async (tx: any) => {
    await tx.orm.public.OneTimeCode
      .where({ userId, purpose, usedAt: null })
      .updateAndCount({ usedAt: toInstant(now) });
    await tx.orm.public.OneTimeCode.create({
      userId,
      purpose,
      codeHash,
      expiresAt: toInstant(expiresAt),
    });
  });

  return { raw, expiresAt };
}

/**
 * Xác thực & tiêu thụ nguyên tử một mã dùng một lần.
 * Trả về userId nếu hợp lệ, null nếu sai / hết hạn / đã dùng.
 */
export async function consumeOneTimeCode(raw: string, purpose: OneTimePurpose): Promise<string | null> {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const codeHash = hashOneTimeCode(cleaned);
  const now = new Date();

  const row = (await db.orm.public.OneTimeCode
    .where({ codeHash, purpose, usedAt: null })
    .first()) as { id: string; userId: string; expiresAt: unknown } | null;

  if (!row) return null;
  if (toDate(row.expiresAt as any).getTime() <= now.getTime()) return null;

  const updated = await db.orm.public.OneTimeCode
    .where({ id: row.id, usedAt: null })
    .updateAndCount({ usedAt: toInstant(now) });

  return updated === 1 ? row.userId : null;
}
