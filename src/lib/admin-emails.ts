// Hàm thuần (không phụ thuộc next-auth) để dễ kiểm thử.
function parseEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Danh sách email quản trị (được đổi cấu hình dùng chung toàn hệ thống như Gemini API key).
 * Ưu tiên ADMIN_EMAILS; nếu không đặt thì dùng ALLOWED_EMAILS (instance đóng, mọi người đều tin cậy).
 * Nếu cả hai đều trống (đăng ký mở) thì không ai là quản trị — cấu hình qua biến môi trường.
 */
export function getAdminEmails(env: Record<string, string | undefined> = process.env): string[] {
  const admins = parseEmails(env.ADMIN_EMAILS);
  if (admins.length > 0) return admins;
  return parseEmails(env.ALLOWED_EMAILS);
}

export function isAdminEmail(
  email: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  if (!email) return false;
  return getAdminEmails(env).includes(email.trim().toLowerCase());
}
