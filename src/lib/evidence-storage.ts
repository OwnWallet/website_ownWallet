// Lưu ảnh chứng từ trên S3 (bucket riêng tư). Server-only — KHÔNG phải server action.
//
// Transaction.evidenceUrl chứa một trong các dạng:
//  - "s3:<key>"            ảnh trên S3, key = <prefix>/<userId>/<uuid>.<ext>
//  - "data:image/...;base64" ảnh lưu thẳng trong DB (chưa cấu hình S3, hoặc dữ liệu cũ)
//  - "/api/uploads/..."    ảnh cũ trên đĩa
// Giá trị "s3:" chỉ do server tự tạo sau khi tải lên; client không bao giờ gửi được key.
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { isSafeEvidenceDataUrl, sniffImageMime } from "@/lib/evidence";
import { ActionError } from "@/lib/optimistic-update";

export const S3_REF_PREFIX = "s3:";
const DEFAULT_TTL_SECONDS = 300;
const UPLOAD_CONCURRENCY = 5;

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
};

const env = (name: string) => process.env[name]?.trim() || "";

export function isS3Configured(): boolean {
  return ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].every((k) => env(k) !== "");
}

let cached: S3Client | null = null;
function client(): S3Client {
  if (!isS3Configured()) throw new Error("S3 chưa được cấu hình");
  cached ??= new S3Client({
    region: env("S3_REGION"),
    endpoint: env("S3_ENDPOINT") || undefined,
    forcePathStyle: env("S3_FORCE_PATH_STYLE") === "true",
    credentials: { accessKeyId: env("S3_ACCESS_KEY_ID"), secretAccessKey: env("S3_SECRET_ACCESS_KEY") },
    // R2 / MinIO không hỗ trợ đầy đủ checksum mặc định mới của SDK
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 20_000 },
  });
  return cached;
}

export function isS3Ref(value: string | null | undefined): value is string {
  return typeof value === "string" && value.startsWith(S3_REF_PREFIX);
}

/** Key của ảnh nếu đúng là ảnh thuộc userId này; null nếu không (chốt chặn thứ hai sau kiểm tra chủ giao dịch) */
export function ownedS3Key(ref: string | null | undefined, userId: string): string | null {
  if (!isS3Ref(ref)) return null;
  const key = ref.slice(S3_REF_PREFIX.length);
  const parts = key.split("/");
  if (!userId || parts.length < 2 || parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return parts[parts.length - 2] === userId ? key : null;
}

/** Tách data URL ảnh hợp lệ thành nội dung nhị phân; loại ảnh xác định theo magic bytes */
export function decodeEvidenceDataUrl(dataUrl: string): { bytes: Buffer; mime: string } | null {
  if (!isSafeEvidenceDataUrl(dataUrl)) return null;
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
  const mime = sniffImageMime(bytes);
  return mime ? { bytes, mime } : null;
}

/**
 * Lưu ảnh mới, trả về giá trị ghi vào Transaction.evidenceUrl.
 * Chưa cấu hình S3 → giữ data URL trong DB như trước. Lỗi tải lên → ActionError (không âm thầm mất ảnh).
 */
export async function storeEvidence(userId: string, dataUrl: string | null | undefined): Promise<string | null> {
  if (!dataUrl) return null;
  const image = decodeEvidenceDataUrl(dataUrl);
  if (!image) throw new ActionError("Ảnh chứng từ không hợp lệ hoặc quá lớn.");
  if (!isS3Configured()) return dataUrl;

  const prefix = (env("S3_KEY_PREFIX") || "receipts").replace(/^\/+|\/+$/g, "");
  const key = `${prefix}/${userId}/${randomUUID()}.${EXT[image.mime]}`;
  try {
    await client().send(
      new PutObjectCommand({ Bucket: env("S3_BUCKET"), Key: key, Body: image.bytes, ContentType: image.mime })
    );
  } catch (err) {
    console.error("[evidence] Không tải được ảnh lên S3:", (err as Error)?.name);
    throw new ActionError("Không tải được ảnh chứng từ lên kho lưu trữ. Vui lòng thử lại, hoặc lưu không kèm ảnh.");
  }
  return S3_REF_PREFIX + key;
}

/** Lưu nhiều ảnh (import). Một ảnh lỗi → dọn các ảnh đã tải rồi báo lỗi. */
export async function storeEvidenceBatch(userId: string, dataUrls: (string | null | undefined)[]): Promise<(string | null)[]> {
  const out: (string | null)[] = dataUrls.map(() => null);
  const pending = dataUrls.flatMap((url, i) => (url ? [{ url, i }] : []));
  for (let n = 0; n < pending.length; n += UPLOAD_CONCURRENCY) {
    const chunk = pending.slice(n, n + UPLOAD_CONCURRENCY);
    const results = await Promise.allSettled(chunk.map(({ url }) => storeEvidence(userId, url)));
    results.forEach((r, k) => {
      if (r.status === "fulfilled") out[chunk[k].i] = r.value;
    });
    const failed = results.find((r) => r.status === "rejected");
    if (failed) {
      await deleteEvidence(userId, out);
      throw (failed as PromiseRejectedResult).reason;
    }
  }
  return out;
}

/** Link xem tạm thời. Người gọi phải kiểm tra giao dịch thuộc userId trước. */
export async function signEvidenceUrl(key: string, { download = false }: { download?: boolean } = {}): Promise<string> {
  const ttl = Number(env("S3_PRESIGNED_URL_TTL_SECONDS")) || DEFAULT_TTL_SECONDS;
  const ext = key.split(".").pop();
  return getSignedUrl(
    client(),
    new GetObjectCommand({
      Bucket: env("S3_BUCKET"),
      Key: key,
      ResponseContentDisposition: download ? `attachment; filename="chung-tu.${ext}"` : "inline",
    }),
    { expiresIn: Math.min(3600, Math.max(30, Math.floor(ttl))) }
  );
}

/**
 * Xóa ảnh trên S3 — gọi SAU khi DB đã commit. Không ném lỗi: tệp mồ côi chỉ tốn chỗ,
 * còn báo lỗi sẽ khiến người dùng tưởng thao tác chưa thành công. Bỏ qua giá trị không phải ảnh S3 của userId.
 */
export async function deleteEvidence(userId: string, refs: (string | null | undefined)[]): Promise<void> {
  const keys = [...new Set(refs.map((r) => ownedS3Key(r, userId)).filter((k): k is string => k !== null))];
  if (keys.length === 0 || !isS3Configured()) return;
  for (let n = 0; n < keys.length; n += UPLOAD_CONCURRENCY) {
    const results = await Promise.allSettled(
      keys.slice(n, n + UPLOAD_CONCURRENCY).map((Key) => client().send(new DeleteObjectCommand({ Bucket: env("S3_BUCKET"), Key })))
    );
    for (const r of results) {
      if (r.status === "rejected") console.error("[evidence] Không xóa được ảnh trên S3:", (r.reason as Error)?.name);
    }
  }
}
