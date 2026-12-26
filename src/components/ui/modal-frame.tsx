"use client";

import type { ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { DialogOverlay } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * Khung hộp thoại dùng chung (Base-UI Dialog): giữ Tab trong hộp, Esc để đóng, khóa cuộn nền.
 * Chỉ render khi hộp thoại đang mở; nội dung tự có tiêu đề và nút đóng.
 */
export function ModalFrame({
  onClose,
  className,
  children,
  dismissOnBackdrop = false,
  ...aria
}: {
  onClose: () => void;
  className?: string;
  children: ReactNode;
  /** Bấm ra ngoài để đóng. Để tắt với form nhập liệu, tránh mất nội dung đang gõ. */
  dismissOnBackdrop?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}) {
  return (
    <DialogPrimitive.Root
      open
      disablePointerDismissal={!dismissOnBackdrop}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogOverlay />
        <DialogPrimitive.Popup
          className={cn(
            "fixed top-1/2 left-1/2 z-[100] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 outline-none",
            className
          )}
          {...aria}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
