import { auth } from "@/lib/auth";
import { isAdminEmail } from "@/lib/admin-emails";

export { getAdminEmails, isAdminEmail } from "@/lib/admin-emails";

/** Trả về userId nếu người dùng hiện tại là quản trị, ngược lại null. Ném lỗi nếu chưa đăng nhập. */
export async function getAdminUserId(): Promise<string | null> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return isAdminEmail(session.user.email) ? session.user.id : null;
}
