import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { buildBackup } from "@/lib/backup";
import { rateLimit } from "@/lib/rate-limit";
import { getVNDateParts } from "@/lib/utils";

export const runtime = "nodejs";

/** Tải toàn bộ dữ liệu của người dùng dưới dạng JSON */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  if (!rateLimit(`backup:${session.user.id}`, 10, 10 * 60 * 1000).ok) {
    return NextResponse.json({ error: "Bạn tải quá nhiều lần. Thử lại sau ít phút." }, { status: 429 });
  }
  const { year, month, day } = getVNDateParts(new Date());
  const stamp = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return new NextResponse(JSON.stringify(await buildBackup(session.user.id)), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="ownwallet-sao-luu-${stamp}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
