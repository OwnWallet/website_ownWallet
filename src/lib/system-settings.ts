import type { Pool } from "pg";
import { getPgPool } from "@/lib/pg-pool";
import { decryptSecret, encryptSecret, isEncrypted } from "@/lib/secret-box";

/** Pool dùng chung cho SQL thuần (cùng pool với Prisma) */
export const getPool = getPgPool;

/** Các cấu hình bí mật: mã hóa trước khi lưu DB */
const SECRET_KEYS = new Set(["GEMINI_API_KEY"]);

/**
 * Cache ngắn trong bộ nhớ: đổi cấu hình ở một instance thì các instance khác nhận được sau tối đa 30 giây.
 * (Trước đây ghi thẳng vào process.env nên instance khác giữ giá trị cũ vĩnh viễn.)
 */
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { value: string | null; expiresAt: number }>();

let _tableEnsured = false;
async function ensureTable(pool: Pool): Promise<void> {
  if (_tableEnsured) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "SystemSetting" (
        "key" VARCHAR(255) PRIMARY KEY,
        "value" TEXT NOT NULL,
        "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);
    _tableEnsured = true;
  } catch (err) {
    console.error("[SystemSetting] Failed to ensure table:", err);
  }
}

/** Giá trị trong DB; null = chưa lưu hoặc không đọc được */
async function readStored(key: string): Promise<string | null> {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const pool = getPool();
  if (!pool) return null;
  try {
    await ensureTable(pool);
    const res = await pool.query<{ value: string }>('SELECT "value" FROM "SystemSetting" WHERE "key" = $1 LIMIT 1', [key]);
    let value: string | null = res.rows[0]?.value?.trim() || null;
    // Giá trị cũ lưu dạng văn bản thuần vẫn đọc được; sẽ được mã hóa ở lần lưu kế tiếp
    if (value && isEncrypted(value)) {
      value = decryptSecret(value, key);
      if (value === null) {
        console.error(`[SystemSetting] Không giải mã được "${key}" (AUTH_SECRET đã đổi?). Hãy nhập lại trong Cài đặt.`);
      }
    }
    cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  } catch (err) {
    console.error(`[SystemSetting] Lỗi khi đọc cấu hình "${key}":`, err);
    return null;
  }
}

/**
 * Lấy cấu hình hệ thống: giá trị lưu trong Cài đặt (DB) → biến môi trường → mặc định.
 * DB đứng trước để thay đổi trên giao diện luôn có hiệu lực, kể cả khi server có sẵn biến môi trường.
 */
export async function getSystemSetting(key: string, defaultValue = ""): Promise<string> {
  return (await readStored(key)) || process.env[key]?.trim() || defaultValue;
}

/** Lưu cấu hình hệ thống vào cơ sở dữ liệu (cấu hình bí mật được mã hóa) */
export async function setSystemSetting(key: string, value: string): Promise<void> {
  const pool = getPool();
  if (!pool) throw new Error("DATABASE_URL chưa được cấu hình");

  const stored = SECRET_KEYS.has(key) ? encryptSecret(value, key) : value;
  await ensureTable(pool);
  await pool.query(
    `INSERT INTO "SystemSetting" ("key", "value", "updatedAt")
     VALUES ($1, $2, CURRENT_TIMESTAMP)
     ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = CURRENT_TIMESTAMP`,
    [key, stored]
  );
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}
