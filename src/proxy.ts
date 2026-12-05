import { auth } from "@/lib/auth";
import { NextResponse } from "next/server";

// Routes không cần đăng nhập
const PUBLIC_ROUTES = ["/login", "/register"];

// Các phần mở rộng tĩnh trong public/ không cần qua middleware xác thực
const STATIC_FILE_REGEX = /\.(png|jpg|jpeg|gif|webp|svg|ico|json|txt|woff|woff2)$/i;

export default auth((req) => {
  const { nextUrl, auth: session } = req;
  const { pathname } = nextUrl;

  // Bỏ qua static assets (không áp dụng cho /api/* — API luôn phải qua kiểm tra đăng nhập)
  if (!pathname.startsWith("/api/") && STATIC_FILE_REGEX.test(pathname)) {
    return NextResponse.next();
  }

  const isPublic = PUBLIC_ROUTES.some((r) => pathname.startsWith(r));

  // API routes chưa đăng nhập → trả JSON 401 thay vì redirect HTML
  if (!session && !isPublic && pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Chưa login + vào route bảo vệ → redirect login
  if (!session && !isPublic) {
    return NextResponse.redirect(new URL("/login", nextUrl));
  }

  // Đã login + vào trang auth → redirect dashboard
  if (session && isPublic) {
    return NextResponse.redirect(new URL("/dashboard", nextUrl));
  }

  return NextResponse.next();
});

export const config = {
  // Áp dụng middleware cho tất cả routes ngoại trừ static files, api/auth.
  // Mục thứ 2 bảo đảm MỌI route /api/* (trừ api/auth) đều qua proxy, kể cả path kết thúc bằng .png/.json
  // (mục thứ nhất loại trừ các đuôi tĩnh trên toàn bộ path).
  matcher: [
    "/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|txt|woff2?)).*)",
    "/api/((?!auth/).*)",
  ],
};
