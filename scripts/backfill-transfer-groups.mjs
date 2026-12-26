#!/usr/bin/env node
/**
 * Gán transferGroupId cho các cặp chuyển khoản [TRANSFER] tạo trước khi có cột này.
 *
 *   node scripts/backfill-transfer-groups.mjs [--url <postgres-url>] [--apply]
 *
 * - Mặc định chỉ xem trước (không ghi). Thêm --apply để ghi.
 * - Chỉ ghép khi hai vế là ứng viên DUY NHẤT của nhau: cùng user, số tiền, thời điểm; ngược chiều; khác ví.
 * - Chỉ ghi cột transferGroupId đang NULL, không đụng cột nào khác (kể cả updatedAt).
 * - Hoàn tác: UPDATE "Transaction" SET "transferGroupId" = NULL WHERE "transferGroupId" LIKE 'bf\_%';
 */
import "dotenv/config";
import pg from "pg";

const args = process.argv.slice(2);
const urlIdx = args.indexOf("--url");
const url = urlIdx >= 0 ? args[urlIdx + 1] : process.env.DATABASE_URL;
const apply = args.includes("--apply");
if (!url) {
  console.error("Thiếu DATABASE_URL (hoặc --url)");
  process.exit(2);
}

const PAIRS = `
  WITH legs AS (
    SELECT id, "userId", type, amount, "walletId", "recordedAt"
      FROM "Transaction"
     WHERE left(note, 10) = '[TRANSFER]' AND "transferGroupId" IS NULL
  ), cand AS (
    SELECT o.id AS out_id, i.id AS in_id,
           count(*) OVER (PARTITION BY o.id) AS n_out,
           count(*) OVER (PARTITION BY i.id) AS n_in
      FROM legs o
      JOIN legs i ON i."userId" = o."userId" AND i.amount = o.amount AND i."recordedAt" = o."recordedAt"
                 AND i."walletId" IS DISTINCT FROM o."walletId"
     WHERE o.type = 'EXPENSE' AND i.type = 'INCOME'
  )`;

async function main() {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(`${PAIRS}
      SELECT (SELECT count(*)::int FROM legs) AS legs,
             (SELECT count(*)::int FROM cand WHERE n_out = 1 AND n_in = 1) AS pairs,
             (SELECT count(DISTINCT out_id)::int FROM cand WHERE n_out > 1 OR n_in > 1) AS ambiguous`);
    const { legs, pairs, ambiguous } = rows[0];
    console.log(`Vế chuyển khoản chưa có mã: ${legs}`);
    console.log(`Cặp ghép chắc chắn:         ${pairs} (${pairs * 2} giao dịch)`);
    console.log(`Vế chi không rõ cặp:        ${ambiguous} (bỏ qua)`);
    console.log(`Còn lại (một vế / lệch ngày): ${legs - pairs * 2} (giữ nguyên)`);

    if (!apply) {
      await client.query("ROLLBACK");
      console.log("\nChỉ xem trước. Thêm --apply để ghi.");
      return;
    }
    const res = await client.query(`${PAIRS}, uniq AS (SELECT out_id, in_id FROM cand WHERE n_out = 1 AND n_in = 1)
      UPDATE "Transaction" t SET "transferGroupId" = 'bf_' || u.out_id
        FROM uniq u WHERE t.id IN (u.out_id, u.in_id) AND t."transferGroupId" IS NULL`);
    if (res.rowCount !== pairs * 2) throw new Error(`Số dòng ghi ${res.rowCount} ≠ dự kiến ${pairs * 2}`);
    await client.query("COMMIT");
    console.log(`\n✔ Đã ghi ${res.rowCount} giao dịch.`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("✖ Lỗi, không ghi gì:", e.message);
  process.exit(1);
});
