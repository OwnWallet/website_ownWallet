import { z } from "zod";

/** Email chuẩn hóa: bỏ khoảng trắng, chữ thường — cùng một email không tạo được 2 tài khoản */
const EmailSchema = z.string().trim().toLowerCase().max(254, "Email quá dài").email("Email không hợp lệ");

export const LoginSchema = z.object({
  email: EmailSchema,
  // Giữ tối thiểu 6 để tài khoản cũ vẫn đăng nhập được; chặn chuỗi quá dài (bcrypt chỉ dùng 72 byte)
  password: z.string().min(6, "Mật khẩu ít nhất 6 ký tự").max(128, "Mật khẩu quá dài"),
});

// Mật khẩu mới: 8–72 ký tự (bcrypt bỏ qua phần sau 72 byte)
export const NewPasswordSchema = z
  .string()
  .min(8, "Mật khẩu ít nhất 8 ký tự")
  .max(72, "Mật khẩu tối đa 72 ký tự")
  // Chữ có dấu chiếm 2–3 byte: phần vượt 72 byte bị bcrypt lặng lẽ bỏ qua
  .refine((p) => new TextEncoder().encode(p).length <= 72, "Mật khẩu quá dài (chữ có dấu chiếm nhiều chỗ hơn)");

export const RegisterSchema = z
  .object({
    name: z.string().min(2, "Tên ít nhất 2 ký tự").max(50),
    email: EmailSchema,
    password: NewPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Mật khẩu không khớp",
    path: ["confirmPassword"],
  });

export type LoginInput = z.infer<typeof LoginSchema>;
export type RegisterInput = z.infer<typeof RegisterSchema>;
