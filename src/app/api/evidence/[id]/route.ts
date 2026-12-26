import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { decodeEvidenceDataUrl, isS3Configured, isS3Ref, ownedS3Key, signEvidenceUrl } from "@/lib/evidence-storage";

export const runtime = "nodejs";

const HEADERS = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy": "default-src 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: HEADERS });
}

/** Ảnh chứng từ của 1 giao dịch — chỉ chủ giao dịch xem được. Ảnh S3 trả link tạm thời có hạn. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return fail("Chưa đăng nhập", 401);
  const userId = session.user.id;
  const { id } = await context.params;
  const download = request.nextUrl.searchParams.get("download") === "1";

  try {
    const tx = await db.orm.public.Transaction.select("evidenceUrl").where({ id, userId }).first();
    const value = tx?.evidenceUrl;
    if (!value) return fail("Không tìm thấy ảnh", 404);

    if (isS3Ref(value)) {
      const key = ownedS3Key(value, userId);
      if (!key) return fail("Không tìm thấy ảnh", 404);
      if (!isS3Configured()) return fail("Kho lưu trữ ảnh chưa được cấu hình", 503);
      return new NextResponse(null, { status: 302, headers: { ...HEADERS, Location: await signEvidenceUrl(key, { download }) } });
    }

    // Ảnh cũ trên đĩa: route cũ tự kiểm tra chủ sở hữu
    const legacy = /^\/(?:api\/)?uploads\/([^/?#]+)$/.exec(value);
    if (legacy) {
      return new NextResponse(null, { status: 302, headers: { ...HEADERS, Location: `/api/uploads/${legacy[1]}` } });
    }

    const image = decodeEvidenceDataUrl(value);
    if (!image) return fail("Ảnh không đọc được", 404);
    return new NextResponse(new Uint8Array(image.bytes), {
      headers: {
        ...HEADERS,
        "Content-Type": image.mime,
        "Content-Disposition": download ? `attachment; filename="chung-tu.${image.mime.split("/")[1]}"` : "inline",
      },
    });
  } catch (err) {
    console.error("[evidence] Lỗi tải ảnh:", (err as Error)?.name);
    return fail("Không tải được ảnh. Vui lòng thử lại.", 500);
  }
}
