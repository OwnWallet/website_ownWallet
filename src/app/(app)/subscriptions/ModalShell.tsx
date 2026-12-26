"use client";

import { type ReactNode } from "react";
import { X } from "lucide-react";
import { ModalFrame } from "@/components/ui/modal-frame";

/** Khung hộp thoại dùng chung của trang Gói đăng ký (Esc / giữ Tab / khóa cuộn nền) */
export function ModalShell({
  title,
  subtitle,
  icon,
  onClose,
  children,
  maxWidth = "max-w-lg",
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  if (typeof document === "undefined") return null;
  return (
        <ModalFrame onClose={onClose} dismissOnBackdrop className={`bg-card border border-border shadow-2xl rounded-2xl ${maxWidth} p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain`} aria-label={title}>
          <div className="flex justify-between items-start gap-2 border-b border-border pb-3">
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg text-foreground flex items-center gap-2">
                {icon}
                <span className="truncate">{title}</span>
              </h3>
              {subtitle && <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className="shrink-0 text-muted-foreground hover:text-foreground p-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
          {children}
        </ModalFrame>
      );
}

export const fieldClass =
  "w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-primary focus:ring-2 focus:ring-primary/20";

export const labelClass = "block text-xs font-semibold text-slate-700 mb-1.5";
