import { Pool } from "pg";

/**
 * Pool kết nối Postgres DUY NHẤT của tiến trình — dùng chung cho Prisma (lib/db.ts) và SQL thuần
 * (SystemSetting, CategoryRule, tra cứu email). TLS theo đúng `sslmode` trong DATABASE_URL:
 * không tắt xác thực chứng chỉ (rejectUnauthorized: false mở đường cho tấn công xen giữa).
 *
 * Chịu được việc server DB (Prisma Postgres) chủ động cắt các kết nối nhàn rỗi —
 * nguyên nhân lỗi "SqlConnectionError: read ECONNRESET":
 *  - idleTimeoutMillis ngắn: trả kết nối nhàn rỗi trước khi phía server cắt.
 *  - keepAlive: TCP keep-alive giúp phát hiện / giữ kết nối sống.
 *  - pool.on("error"): kết nối nhàn rỗi bị cắt chỉ bị loại khỏi pool, không làm sập tiến trình.
 */
const globalForPool = globalThis as unknown as { ownwalletPgPool?: Pool };

export function getPgPool(): Pool | null {
  if (!process.env.DATABASE_URL) return null;
  if (!globalForPool.ownwalletPgPool) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 20_000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10_000,
    });
    pool.on("error", (err) => {
      console.warn("[db] Kết nối nhàn rỗi bị đóng, sẽ tự tạo kết nối mới:", err.message);
    });
    globalForPool.ownwalletPgPool = pool;
  }
  return globalForPool.ownwalletPgPool;
}
