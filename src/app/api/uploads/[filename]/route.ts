import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";

const MIME_MAP: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  // .svg intentionally excluded — SVG can contain inline JavaScript (XSS vector)
  ".heic": "image/heic",
  ".heif": "image/heif",
};

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  // Route cũ phục vụ ảnh chứng từ lưu trên đĩa — bắt buộc đăng nhập và chỉ chủ sở hữu được xem
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const { filename } = await context.params;

  // Sanitize filename to prevent directory traversal
  const safeFilename = path.basename(filename);

  // Chỉ trả file nếu nó được gắn vào một giao dịch của chính người dùng này
  const [ownedApi, ownedPublic] = await Promise.all([
    db.orm.public.Transaction.select("id").where({ userId, evidenceUrl: `/api/uploads/${safeFilename}` }).first(),
    db.orm.public.Transaction.select("id").where({ userId, evidenceUrl: `/uploads/${safeFilename}` }).first(),
  ]);
  const owned = ownedApi ?? ownedPublic;
  if (!owned) {
    return new NextResponse("Không tìm thấy tệp tin", { status: 404 });
  }
  const filePath = path.join(process.cwd(), "public", "uploads", safeFilename);

  if (!fs.existsSync(filePath)) {
    return new NextResponse("Không tìm thấy tệp tin", { status: 404 });
  }

  try {
    const fileBuffer = fs.readFileSync(filePath);
    const ext = path.extname(safeFilename).toLowerCase();
    const contentType = MIME_MAP[ext] || "application/octet-stream";

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new NextResponse("Lỗi đọc tệp tin", { status: 500 });
  }
}

