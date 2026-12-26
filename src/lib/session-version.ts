import { createHash } from "crypto";
import { db } from "@/lib/db";

/**
 * Thu hồi phiên JWT khi đổi mật khẩu — không cần thêm cột DB.
 *
 * JWT mang "dấu vân tay" của password hash tại lúc đăng nhập. Mỗi lần xác thực, so với hash hiện tại trong DB
 * (cache 60 giây / instance): đổi mật khẩu hoặc xóa tài khoản → mọi phiên cũ hết hiệu lực sau tối đa 60 giây.
 */
const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

type Entry = { version: string | null; expiresAt: number };
const globalForVersions = globalThis as unknown as { ownwalletSessionVersions?: Map<string, Entry> };
const cache = (globalForVersions.ownwalletSessionVersions ??= new Map<string, Entry>());

export function fingerprintPassword(userId: string, passwordHash: string): string {
  return createHash("sha256").update(`session:${userId}:${passwordHash}`).digest("base64url").slice(0, 24);
}

function remember(userId: string, version: string | null): string | null {
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(userId, { version, expiresAt: Date.now() + TTL_MS });
  return version;
}

/** Đọc từ DB; null = tài khoản không còn tồn tại. Ném lỗi khi DB không truy cập được. */
export async function loadSessionVersion(userId: string): Promise<string | null> {
  const user = await db.orm.public.User.select("id", "password").where({ id: userId }).first();
  return remember(userId, user ? fingerprintPassword(userId, user.password) : null);
}

export async function isSessionVersionCurrent(userId: string, version: string): Promise<boolean> {
  const cached = cache.get(userId);
  if (cached && cached.expiresAt > Date.now() && cached.version === version) return true;
  try {
    // Cache lệch có thể do vừa đổi mật khẩu ở instance khác → luôn hỏi lại DB trước khi từ chối
    return (await loadSessionVersion(userId)) === version;
  } catch (err) {
    // DB tạm lỗi: không đăng xuất người dùng (mọi thao tác dữ liệu cũng đang lỗi)
    console.error("[auth] Không kiểm tra được phiên đăng nhập:", (err as Error)?.message);
    return true;
  }
}

/** Gọi ngay sau khi đổi mật khẩu để instance hiện tại từ chối phiên cũ tức thì */
export function clearSessionVersion(userId: string) {
  cache.delete(userId);
}
