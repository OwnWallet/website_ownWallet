/**
 * Bộ giới hạn tần suất (fixed window) lưu trong bộ nhớ tiến trình.
 *
 * Lưu ý: trên môi trường serverless (Vercel) mỗi instance có bộ nhớ riêng nên đây là
 * lớp bảo vệ "best-effort". Muốn chặt chẽ tuyệt đối cần kho dùng chung (Redis/KV).
 */
type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export type RateLimitResult = { ok: boolean; retryAfterMs: number };

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  if (buckets.size > MAX_BUCKETS) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }

  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterMs: 0 };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterMs: bucket.resetAt - now };
  }
  bucket.count++;
  return { ok: true, retryAfterMs: 0 };
}

export function resetRateLimit(key: string) {
  buckets.delete(key);
}

/** Lấy IP client từ header do proxy/CDN gắn vào (x-forwarded-for, x-real-ip). */
export function getClientIp(headers: Headers | null | undefined): string {
  const forwarded = headers?.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim() || "unknown";
  return headers?.get("x-real-ip")?.trim() || "unknown";
}

/** Định dạng thời gian chờ thân thiện (VD: "3 phút", "45 giây"). */
export function formatRetryAfter(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds} giây`;
  return `${Math.ceil(seconds / 60)} phút`;
}
