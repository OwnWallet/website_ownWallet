import { z } from "zod";

export const LoginSchema = z.object({
  email: z.string().email("Email không hợp lệ"),
  // Giữ tối thiểu 6 để tài khoản cũ vẫn đăng nhập được; chặn chuỗi quá dài (bcrypt chỉ dùng 72 byte)
  password: z.string().min(6, "Mật khẩu ít nhất 6 ký tự").max(128, "Mật khẩu quá dài"),
});

// Mật khẩu mới: 8–72 ký tự (bcrypt bỏ qua phần sau 72 byte)
export const NewPasswordSchema = z
  .string()
  .min(8, "Mật khẩu ít nhất 8 ký tự")
  .max(72, "Mật khẩu tối đa 72 ký tự");

export const RegisterSchema = z
  .object({
    name: z.string().min(2, "Tên ít nhất 2 ký tự").max(50),
    email: z.string().email("Email không hợp lệ").max(254),
    password: NewPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Mật khẩu không khớp",
    path: ["confirmPassword"],
  });

export type LoginInput = z.infer<typeof LoginSchema>;
export type RegisterInput = z.infer<typeof RegisterSchema>;
