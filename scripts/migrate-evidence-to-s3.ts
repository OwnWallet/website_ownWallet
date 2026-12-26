/**
 * Chuyển ảnh chứng từ base64 trong DB lên S3.
 *
 *   npx tsx scripts/migrate-evidence-to-s3.ts                xem trước (không ghi gì)
 *   npx tsx scripts/migrate-evidence-to-s3.ts --apply        chuyển lên S3
 *   npx tsx scripts/migrate-evidence-to-s3.ts --revert       đưa ảnh S3 về lại DB (thêm --apply để ghi)
 *
 * An toàn: tải lên → tải về đối chiếu SHA-256 → chỉ khi khớp mới đổi evidenceUrl, và chỉ khi giá trị trong DB
 * chưa bị ai sửa. Không đụng cột khác (kể cả updatedAt). Dừng giữa chừng thì chạy lại được.
 * Chỉ chạy khi MỌI môi trường dùng chung DB đã có code đọc S3 và đủ biến S3_*, nếu không ảnh sẽ không mở được ở đó.
 */
import "dotenv/config";
import { createHash } from "node:crypto";
import pg from "pg";
import {
  decodeEvidenceDataUrl, deleteEvidence, isS3Configured, ownedS3Key, signEvidenceUrl, storeEvidence,
} from "../src/lib/evidence-storage";

const apply = process.argv.includes("--apply");
const revert = process.argv.includes("--revert");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function download(key: string): Promise<{ bytes: Buffer; mime: string }> {
  const res = await fetch(await signEvidenceUrl(key));
  if (!res.ok) throw new Error(`Tải về lỗi HTTP ${res.status}`);
  return { bytes: Buffer.from(await res.arrayBuffer()), mime: res.headers.get("content-type") ?? "" };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Thiếu DATABASE_URL");
  if (!isS3Configured()) throw new Error("Thiếu cấu hình S3_*");
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  let done = 0;
  let skipped = 0;
  let failed = 0;
  try {
    const { rows } = await client.query<{ id: string; userId: string; size: number }>(
      `SELECT id, "userId", length("evidenceUrl")::int AS size FROM "Transaction"
        WHERE left("evidenceUrl", $1) = $2 ORDER BY id`,
      revert ? [3, "s3:"] : [5, "data:"]
    );
    const mb = rows.reduce((s, r) => s + r.size, 0) / 1024 / 1024;
    console.log(revert ? `Ảnh đang ở S3: ${rows.length}` : `Ảnh base64 trong DB: ${rows.length} (${mb.toFixed(1)} MB)`);
    if (!apply) return void console.log("Chỉ xem trước. Thêm --apply để ghi.");

    for (const { id, userId } of rows) {
      const old: string | undefined = (await client.query(`SELECT "evidenceUrl" AS v FROM "Transaction" WHERE id = $1`, [id])).rows[0]?.v;
      let created: string | null = null;
      try {
        let next: string;
        if (revert) {
          const key = ownedS3Key(old, userId);
          if (!key) throw new Error("khóa S3 không hợp lệ");
          const { bytes, mime } = await download(key);
          next = `data:${mime};base64,${bytes.toString("base64")}`;
          const check = decodeEvidenceDataUrl(next);
          if (!check || sha(check.bytes) !== sha(bytes)) throw new Error("ảnh tải về không hợp lệ");
        } else {
          const image = old ? decodeEvidenceDataUrl(old) : null;
          if (!image) {
            skipped++;
            console.log(`– ${id}: không phải ảnh hợp lệ, giữ nguyên`);
            continue;
          }
          created = await storeEvidence(userId, old);
          const key = ownedS3Key(created, userId);
          if (!key || !created) throw new Error("không tạo được khóa S3");
          if (sha((await download(key)).bytes) !== sha(image.bytes)) throw new Error("SHA-256 không khớp");
          next = created;
        }
        const res = await client.query(`UPDATE "Transaction" SET "evidenceUrl" = $1 WHERE id = $2 AND "evidenceUrl" = $3`, [next, id, old]);
        if (res.rowCount !== 1) throw new Error("giao dịch vừa bị sửa, bỏ qua");
        // Khi --revert, ảnh trên S3 được giữ lại làm bản dự phòng
        done++;
      } catch (err) {
        failed++;
        await deleteEvidence(userId, [created]);
        console.error(`✖ ${id}: ${(err as Error).message}`);
      }
    }
    console.log(`Xong ${done}, bỏ qua ${skipped}, lỗi ${failed}.`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("✖", e.message);
  process.exit(1);
});
