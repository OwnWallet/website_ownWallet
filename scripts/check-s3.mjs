#!/usr/bin/env node
/**
 * Kiểm tra cấu hình S3 cho ảnh chứng từ: ghi → đọc → link tạm → chặn công khai → xóa.
 *
 *   node scripts/check-s3.mjs
 *
 * Chỉ tạo và xóa một tệp thử riêng (<prefix>/_healthcheck/<uuid>.txt). Không in khóa bí mật.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand, GetBucketVersioningCommand, GetObjectCommand, GetPublicAccessBlockCommand,
  HeadObjectCommand, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const env = (k) => process.env[k]?.trim() || "";
const missing = ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter((k) => !env(k));
if (missing.length) {
  console.error("Thiếu biến môi trường:", missing.join(", "));
  process.exit(2);
}
const s3 = new S3Client({
  region: env("S3_REGION"),
  endpoint: env("S3_ENDPOINT") || undefined,
  forcePathStyle: env("S3_FORCE_PATH_STYLE") === "true",
  credentials: { accessKeyId: env("S3_ACCESS_KEY_ID"), secretAccessKey: env("S3_SECRET_ACCESS_KEY") },
});
const Bucket = env("S3_BUCKET");
const prefix = (env("S3_KEY_PREFIX") || "receipts").replace(/^\/+|\/+$/g, "");
const Key = `${prefix}/_healthcheck/${randomUUID()}.txt`;
const body = "ownwallet s3 check";

let failed = 0;
async function step(name, fn, { optional = false } = {}) {
  try {
    const info = await fn();
    console.log(`✔ ${name}${info ? `: ${info}` : ""}`);
    return true;
  } catch (e) {
    const status = e?.$metadata?.httpStatusCode;
    console.log(`${optional ? "–" : "✖"} ${name}: ${e?.name ?? "Error"}${status ? ` (HTTP ${status})` : ""}${optional ? " — bỏ qua, khóa không có quyền xem" : ` ${e?.message ?? ""}`}`);
    if (!optional) failed++;
    return false;
  }
}

const wrote = await step("Ghi tệp", async () => void (await s3.send(new PutObjectCommand({ Bucket, Key, Body: body, ContentType: "text/plain" }))));
if (wrote) {
  await step("Đọc lại đúng nội dung", async () => {
    const got = await (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToString();
    if (got !== body) throw new Error("nội dung không khớp");
  });
  let signed = "";
  await step("Link tạm (presigned)", async () => {
    signed = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key }), { expiresIn: 60 });
    const r = await fetch(signed);
    if (!r.ok || (await r.text()) !== body) throw new Error(`HTTP ${r.status}`);
  });
  await step("Không có link tạm thì bị chặn", async () => {
    if (!signed) throw new Error("chưa có link để thử");
    const r = await fetch(signed.split("?")[0]);
    if (r.ok) throw new Error("BUCKET ĐANG CÔNG KHAI — ai cũng đọc được ảnh");
    return `HTTP ${r.status}`;
  });
  await step("Xóa tệp", async () => {
    await s3.send(new DeleteObjectCommand({ Bucket, Key }));
    const gone = await s3.send(new HeadObjectCommand({ Bucket, Key })).then(() => false, (e) => [403, 404].includes(e?.$metadata?.httpStatusCode));
    if (!gone) throw new Error(`tệp vẫn còn: ${Key}`);
  });
}
await step("Chặn truy cập công khai", async () => {
  const c = (await s3.send(new GetPublicAccessBlockCommand({ Bucket }))).PublicAccessBlockConfiguration ?? {};
  return ["BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets"].every((k) => c[k]) ? "bật đủ 4 mục" : "CHƯA bật đủ";
}, { optional: true });
await step("Versioning", async () => (await s3.send(new GetBucketVersioningCommand({ Bucket }))).Status ?? "chưa bật", { optional: true });

console.log(failed ? `\n${failed} bước thất bại.` : "\nS3 sẵn sàng.");
process.exitCode = failed ? 1 : 0;
