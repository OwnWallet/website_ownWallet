import { z } from "zod";
import { NewPasswordSchema } from "@/schemas/auth";

const PASSWORD_MISMATCH = { message: "Mật khẩu xác nhận không khớp", path: ["confirmPassword"] };

export const ChangePasswordSchema = z
  .object({
    oldPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại").max(128, "Mật khẩu quá dài"),
    newPassword: NewPasswordSchema,
    confirmPassword: z.string().min(1, "Xác nhận mật khẩu mới"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, PASSWORD_MISMATCH);

/** Đặt mật khẩu ngay sau khi đăng nhập Google — không cần mật khẩu hiện tại (tài khoản Google có mật khẩu ngẫu nhiên) */
export const SetPasswordSchema = z
  .object({
    oldPassword: z.string().optional().transform(() => ""),
    newPassword: NewPasswordSchema,
    confirmPassword: z.string().min(1, "Xác nhận mật khẩu mới"),
  })
  .refine((data) => data.newPassword === data.confirmPassword, PASSWORD_MISMATCH);

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export const UpdateProfileSchema = z.object({
  name: z.string().min(1, "Tên không được để trống").max(100),
  timezone: z.string().default("Asia/Ho_Chi_Minh").refine(isValidTimeZone, "Múi giờ không hợp lệ"),
});

export const CreateCategorySchema = z.object({
  name: z.string().min(1, "Nhập tên danh mục").max(50),
  type: z.enum(["EXPENSE", "INCOME", "INVEST", "DEBT", "SAVINGS"] as const, {
    error: "Chọn loại danh mục",
  }),
  color: z
    .string()
    .regex(/^#([0-9a-fA-F]{3}){1,2}$/, "Mã màu hex không hợp lệ (VD: #f97316)"),
  icon: z.string().max(10).default("📁"),
});

export type ChangePasswordInput = z.infer<typeof ChangePasswordSchema>;
export type UpdateProfileInput = z.infer<typeof UpdateProfileSchema>;
export type CreateCategoryInput = z.infer<typeof CreateCategorySchema>;
