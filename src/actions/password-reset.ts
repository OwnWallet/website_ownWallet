"use server";

import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { z } from "zod";
import { db } from "@/lib/db";
import { findUsersByEmail } from "@/lib/user-lookup";
import { consumeOneTimeCode, issueOneTimeCode } from "@/lib/one-time-code";
import { isMailerConfigured, sendEmail } from "@/lib/mailer";
import { formatRetryAfter, getClientIp, rateLimit } from "@/lib/rate-limit";
import { clearSessionVersion } from "@/lib/session-version";

const RESET_TTL_MS = 30 * 60_000; // 30 phút

const RequestResetSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email không hợp lệ"),
});

const ConfirmResetSchema = z
  .object({
    token: z.string().trim().min(16, "Liên kết đặt lại mật khẩu không hợp lệ"),
    newPassword: z.string().min(8, "Mật khẩu mới phải có ít nhất 8 ký tự").max(128),
    confirmPassword: z.string().min(1, "Vui lòng xác nhận mật khẩu mới"),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "Mật khẩu xác nhận không khớp",
    path: ["confirmPassword"],
  });

export type PasswordResetState = {
  error?: string;
  success?: string;
  devResetUrl?: string;
} | null;

/** Không lấy tên miền từ header ở production: kẻ gửi yêu cầu có thể giả Host để liên kết trong email trỏ về trang của họ */
function resolveAppOrigin(hdrs: Headers): string | null {
  const configured = process.env.AUTH_URL?.trim() || process.env.NEXTAUTH_URL?.trim();
  if (configured && URL.canParse(configured)) return new URL(configured).origin;
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel}`;
  if (process.env.NODE_ENV === "production") return null;
  const proto = hdrs.get("x-forwarded-proto") || "http";
  const host = hdrs.get("x-forwarded-host") || hdrs.get("host") || "localhost:3000";
  return `${proto}://${host}`;
}

export async function requestPasswordResetAction(
  _prev: PasswordResetState,
  formData: FormData
): Promise<PasswordResetState> {
  const hdrs = await headers();
  const ip = getClientIp(hdrs);
  const ipLimit = rateLimit(`pw-reset:ip:${ip}`, 5, 15 * 60_000);
  if (!ipLimit.ok) {
    return { error: `Bạn đã yêu cầu quá nhiều lần. Thử lại sau ${formatRetryAfter(ipLimit.retryAfterMs)}.` };
  }

  const parsed = RequestResetSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Email không hợp lệ" };
  }

  if (!isMailerConfigured()) {
    return {
      error:
        "Máy chủ chưa cấu hình dịch vụ gửi email (RESEND_API_KEY). Bạn có thể đăng nhập bằng Google với đúng email tài khoản rồi đặt lại mật khẩu trong Cài đặt.",
    };
  }

  const origin = resolveAppOrigin(hdrs);
  if (!origin) return { error: "Máy chủ chưa cấu hình địa chỉ trang web (NEXTAUTH_URL) nên không gửi được liên kết đặt lại mật khẩu." };

  const email = parsed.data.email;
  const emailLimit = rateLimit(`pw-reset:email:${email}`, 3, 15 * 60_000);
  if (!emailLimit.ok) {
    return { error: `Email này vừa nhận yêu cầu đặt lại. Thử lại sau ${formatRetryAfter(emailLimit.retryAfterMs)}.` };
  }

  const genericOk =
    "Nếu email tồn tại trong hệ thống, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu (hiệu lực 30 phút). Hãy kiểm tra hộp thư đến và thư rác.";

  const users = await findUsersByEmail(email);
  if (users.length !== 1) {
    return { success: genericOk };
  }

  const user = users[0];
  const { raw } = await issueOneTimeCode(user.id, "PASSWORD_RESET", RESET_TTL_MS);
  const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(raw)}`;

  const sent = await sendEmail({
    to: user.email,
    subject: "Đặt lại mật khẩu OwnWallet",
    text: `Bạn vừa yêu cầu đặt lại mật khẩu OwnWallet.\n\nMở liên kết sau trong vòng 30 phút:\n${resetUrl}\n\nNếu không phải bạn yêu cầu, hãy bỏ qua email này.`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;color:#0f172a">
      <h2 style="color:#c2410c">Đặt lại mật khẩu OwnWallet</h2>
      <p>Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản <strong>${user.email}</strong>.</p>
      <p style="margin:24px 0"><a href="${resetUrl}" style="background:#c2410c;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">Đặt lại mật khẩu</a></p>
      <p style="font-size:13px;color:#475569">Liên kết có hiệu lực trong 30 phút và chỉ dùng được một lần. Nếu không phải bạn yêu cầu, hãy bỏ qua email này.</p>
    </div>`,
  });

  if (!sent.sent) {
    return { error: sent.error ?? "Không thể gửi email đặt lại mật khẩu." };
  }

  return {
    success: genericOk,
    ...(sent.provider === "dev-console" ? { devResetUrl: resetUrl } : {}),
  };
}

export async function resetPasswordAction(
  _prev: PasswordResetState,
  formData: FormData
): Promise<PasswordResetState> {
  const ip = getClientIp(await headers());
  const ipLimit = rateLimit(`pw-confirm:ip:${ip}`, 10, 15 * 60_000);
  if (!ipLimit.ok) {
    return { error: `Thử lại sau ${formatRetryAfter(ipLimit.retryAfterMs)}.` };
  }

  const parsed = ConfirmResetSchema.safeParse({
    token: formData.get("token"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ" };
  }

  const userId = await consumeOneTimeCode(parsed.data.token, "PASSWORD_RESET");
  if (!userId) {
    return { error: "Liên kết đặt lại mật khẩu không hợp lệ, đã được sử dụng hoặc đã hết hạn." };
  }

  const hashedPassword = await bcrypt.hash(parsed.data.newPassword, 12);
  await db.orm.public.User.where({ id: userId }).updateAndCount({ password: hashedPassword });
  clearSessionVersion(userId);

  return { success: "Đã đặt lại mật khẩu thành công. Mọi thiết bị cũ đã được đăng xuất." };
}
