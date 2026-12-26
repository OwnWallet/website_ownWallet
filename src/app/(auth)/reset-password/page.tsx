"use client";

import { Suspense, useActionState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { resetPasswordAction } from "@/actions/password-reset";
import { PasswordInput } from "@/components/ui/password-input";

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";
  const [state, formAction, isPending] = useActionState(resetPasswordAction, null);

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
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Đặt lại mật khẩu</h1>
          <p className="text-sm text-muted-foreground mt-1.5">Nhập mật khẩu mới cho tài khoản của bạn</p>
        </div>

        <div className="card shadow-2xl border-[var(--border-strong)] p-6 sm:p-8 space-y-5">
          {!token && !state?.success && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>Liên kết thiếu mã xác thực. Vui lòng yêu cầu gửi lại email đặt lại mật khẩu.</span>
            </div>
          )}

          {state?.error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{state.error}</span>
            </div>
          )}

          {state?.success ? (
            <div role="status" className="space-y-4">
              <div className="flex items-start gap-2.5 p-3.5 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{state.success}</span>
              </div>
              <Link
                href="/login?reset=1"
                className="w-full py-2.5 px-4 bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-sm rounded-lg flex items-center justify-center gap-2 transition-all shadow-md shadow-orange-600/20"
              >
                Đăng nhập với mật khẩu mới
              </Link>
            </div>
          ) : (
            <form action={formAction} className="space-y-4">
              <input type="hidden" name="token" value={token} />

              <div>
                <label
                  htmlFor="new-password"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5"
                >
                  Mật khẩu mới <span aria-hidden="true">*</span>
                </label>
                <PasswordInput
                  id="new-password"
                  name="newPassword"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  aria-describedby="new-password-hint"
                  placeholder="Tối thiểu 8 ký tự"
                  className="w-full px-3.5 py-2.5 bg-elevated border border-border-strong rounded-lg text-sm text-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
                <p id="new-password-hint" className="text-xs text-muted-foreground mt-1">
                  Tối thiểu 8 ký tự. Đổi mật khẩu sẽ tự đăng xuất các thiết bị khác.
                </p>
              </div>

              <div>
                <label
                  htmlFor="confirm-password"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5"
                >
                  Xác nhận mật khẩu mới <span aria-hidden="true">*</span>
                </label>
                <PasswordInput
                  id="confirm-password"
                  name="confirmPassword"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  placeholder="Nhập lại mật khẩu mới"
                  className="w-full px-3.5 py-2.5 bg-elevated border border-border-strong rounded-lg text-sm text-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                />
              </div>

              <button
                type="submit"
                disabled={isPending || !token}
                className="w-full py-2.5 px-4 bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground font-medium text-sm rounded-lg flex items-center justify-center gap-2 transition-all shadow-md shadow-orange-600/20 cursor-pointer"
              >
                {isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang cập nhật...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>Lưu mật khẩu mới</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-xs text-muted-foreground mt-6">
          <Link
            href="/forgot-password"
            className="inline-flex items-center gap-1 font-semibold text-orange-700 hover:text-orange-800 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Gửi lại liên kết khác
          </Link>
        </p>
      </div>
    </main>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--background)]">
          <Loader2 className="w-6 h-6 animate-spin text-orange-500" />
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
