import { getPgPool } from "@/lib/pg-pool";

export interface UserLoginRow {
  id: string;
  email: string;
  name: string | null;
  password: string;
}

/**
 * Tìm tài khoản theo email KHÔNG phân biệt hoa/thường. Email mới luôn lưu chữ thường, nhưng tài khoản tạo
 * trước đây có thể lưu "Ten@Gmail.com" → vẫn phải đăng nhập được. Có thể trả nhiều dòng (tài khoản trùng cũ):
 * dòng khớp chính xác đứng trước, sau đó tới tài khoản tạo sớm nhất.
 */
export async function findUsersByEmail(email: string): Promise<UserLoginRow[]> {
  const pool = getPgPool();
  if (!pool) throw new Error("DATABASE_URL chưa được cấu hình");
  const res = await pool.query<UserLoginRow>(
    `SELECT "id", "email", "name", "password" FROM "User"
      WHERE lower("email") = $1 ORDER BY ("email" = $1) DESC, "createdAt" ASC LIMIT 5`,
    [email.trim().toLowerCase()]
  );
  return res.rows;
}
