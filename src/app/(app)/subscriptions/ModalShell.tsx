"use client";

import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { DialogA11y } from "@/components/ui/dialog-a11y";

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
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <DialogA11y onClose={onClose}>
      <div
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-backdrop-in"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className={`bg-card border border-border shadow-2xl rounded-2xl ${maxWidth} w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto overscroll-contain animate-scale-in`}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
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
              className="shrink-0 text-muted-foreground hover:text-foreground p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
          {children}
        </div>
      </div>
    </DialogA11y>,
    document.body
  );
}

export const fieldClass =
  "w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 dark:border-slate-700 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/20";

export const labelClass = "block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5";
