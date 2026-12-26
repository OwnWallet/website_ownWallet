import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { MAX_EVIDENCE_BYTES, sniffImageMime } from "@/lib/evidence";
import { formatRetryAfter, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

// Phần dư cho boundary của multipart
const MAX_BODY_SIZE = MAX_EVIDENCE_BYTES + 64 * 1024;
const UPLOAD_WINDOW_MS = 10 * 60 * 1000;
const UPLOAD_MAX_PER_WINDOW = 30;

/** Tiêu đề bảo mật chung cho mọi response của route này */
function withSecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Content-Security-Policy", "default-src 'none'");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

function fail(error: string, status: number): NextResponse {
  return withSecurityHeaders(NextResponse.json({ error }, { status }));
}

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) return fail("Chưa đăng nhập", 401);

    const limit = rateLimit(`upload:${session.user.id}`, UPLOAD_MAX_PER_WINDOW, UPLOAD_WINDOW_MS);
    if (!limit.ok) return fail(`Bạn tải ảnh quá nhiều. Thử lại sau ${formatRetryAfter(limit.retryAfterMs)}.`, 429);

    // Chặn body quá lớn trước khi đọc vào bộ nhớ
    if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY_SIZE) {
      return fail("Kích thước ảnh tối đa là 3MB", 413);
    }

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return fail("Định dạng request không hợp lệ", 400);
    }

    const file = formData.get("file");
    if (!file || typeof file === "string") return fail("Không tìm thấy file ảnh đính kèm", 400);
    if (file.size > MAX_EVIDENCE_BYTES) return fail("Kích thước ảnh tối đa là 3MB", 413);

    // Serverless-safe: encode as Base64 data URL to avoid read-only filesystem errors (/var/task) on Vercel
    const buffer = Buffer.from(await file.arrayBuffer());
    // Định dạng xác định theo nội dung file, không theo Content-Type do client gửi. SVG bị từ chối vì có thể chứa script.
    const mimeType = sniffImageMime(buffer);
    if (!mimeType) return fail("Chỉ hỗ trợ file hình ảnh (JPG, PNG, WEBP, GIF, HEIC). SVG không được phép.", 400);
    const dataUrl = `data:${mimeType};base64,${buffer.toString("base64")}`;

    return withSecurityHeaders(
      NextResponse.json({
        success: true,
        url: dataUrl,
      })
    );
  } catch (err: unknown) {
    console.error("[upload] Lỗi tải ảnh:", err);
    return fail("Lỗi tải ảnh lên. Vui lòng thử lại.", 500);
  }
}
