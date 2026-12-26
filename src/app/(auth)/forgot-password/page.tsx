"use client";

import { useActionState } from "react";
import Link from "next/link";
import Image from "next/image";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail } from "lucide-react";
import { requestPasswordResetAction } from "@/actions/password-reset";

export default function ForgotPasswordPage() {
  const [state, formAction, isPending] = useActionState(requestPasswordResetAction, null);

  return (
    <main className="min-h-screen flex items-center justify-center p-4 bg-[var(--background)]">
      <div className="w-full max-w-md">
        <div className="text-center mb-8 flex flex-col items-center">
          <Link href="/" className="inline-block mb-3">
            <Image
              src="/logo-transparent.png"
              alt="OwnWallet"
              width={200}
              height={58}
              className="h-14 w-auto object-contain mx-auto"
              priority
            />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Quên mật khẩu</h1>
          <p className="text-sm text-muted-foreground mt-1.5">
            Nhập email tài khoản để nhận liên kết đặt lại mật khẩu
          </p>
        </div>

        <div className="card shadow-2xl border-[var(--border-strong)] p-6 sm:p-8 space-y-5">
          {state?.error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{state.error}</span>
            </div>
          )}

          {state?.success && (
            <div
              role="status"
              className="space-y-2 p-3.5 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{state.success}</span>
              </div>
              {state.devResetUrl && (
                <div className="pt-2 border-t border-emerald-200 text-xs">
                  <p className="font-semibold mb-1">Chế độ phát triển (chưa bật RESEND_API_KEY):</p>
                  <Link href={state.devResetUrl} className="text-orange-700 underline break-all font-medium">
                    Mở liên kết đặt lại mật khẩu
                  </Link>
                </div>
              )}
            </div>
          )}

          <form action={formAction} className="space-y-4">
            <div>
              <label
                htmlFor="reset-email"
                className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5"
              >
                Email tài khoản <span aria-hidden="true">*</span>
              </label>
              <input
                id="reset-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="done"
                required
                placeholder="name@example.com"
                className="w-full px-3.5 py-2.5 bg-elevated border border-border-strong rounded-lg text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
              />
            </div>

            <button
              type="submit"
              disabled={isPending}
              className="w-full py-2.5 px-4 bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground font-medium text-sm rounded-lg flex items-center justify-center gap-2 transition-all shadow-md shadow-orange-600/20 cursor-pointer"
            >
              {isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang gửi yêu cầu...</span>
                </>
              ) : (
                <>
                  <Mail className="w-4 h-4" />
                  <span>Gửi liên kết đặt lại mật khẩu</span>
                </>
              )}
            </button>
          </form>

          <p className="text-xs text-muted-foreground leading-relaxed border-t border-border pt-4">
            Mẹo: Nếu tài khoản trùng email Google, bạn cũng có thể bấm <strong>Tiếp tục với Google</strong> ở trang đăng nhập rồi đặt mật khẩu mới trong Cài đặt (trong vòng 15 phút).
          </p>
        </div>

        <p className="text-center text-xs text-muted-foreground mt-6">
          <Link
            href="/login"
            className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:text-orange-800 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Quay lại đăng nhập
          </Link>
        </p>
      </div>
    </main>
  );
}
