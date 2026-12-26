import { createHash, randomBytes } from "crypto";
import { db } from "@/lib/db";
import { toInstant } from "@/lib/utils";

export const API_TOKEN_PREFIX = "ow_";

export function hashApiToken(raw: string): string {
  return createHash("sha256").update(`apitoken:${raw.trim()}`).digest("hex");
}

export function generateApiToken(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
}

export async function createUserApiToken(userId: string, name: string) {
  const cleanName = name.trim().slice(0, 60);
  if (!cleanName) throw new Error("Tên khóa không được để trống");

  const rawToken = generateApiToken();
  const tokenHash = hashApiToken(rawToken);
  const created = (await db.orm.public.ApiToken.create({
    userId,
    name: cleanName,
    tokenHash,
  })) as { id: string; name: string; createdAt: unknown };

  return {
    id: created.id,
    name: created.name,
    rawToken,
  };
}

/** Xác thực header Authorization: Bearer ow_... (hoặc x-api-key). Trả về userId nếu hợp lệ. */
export async function authenticateApiToken(headers: Headers): Promise<{ userId: string; tokenId: string } | null> {
  const authHeader = headers.get("authorization")?.trim() ?? "";
  let raw = "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    raw = authHeader.slice(7).trim();
  } else {
    raw = headers.get("x-api-key")?.trim() ?? "";
  }

  if (!raw || !raw.startsWith(API_TOKEN_PREFIX) || raw.length < 20 || raw.length > 128) {
    return null;
  }

  const tokenHash = hashApiToken(raw);
  const row = (await db.orm.public.ApiToken.select("id", "userId").where({ tokenHash }).first()) as
    | { id: string; userId: string }
    | null;

  if (!row) return null;

  // Cập nhật lastUsedAt (không chặn response nếu lỗi phụ)
  db.orm.public.ApiToken.where({ id: row.id })
    .updateAndCount({ lastUsedAt: toInstant(new Date()) })
    .catch(() => {});

  return { userId: row.userId, tokenId: row.id };
}
