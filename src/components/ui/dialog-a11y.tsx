"use client";

import { useRef, type ReactNode } from "react";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";

/**
 * Bọc một hộp thoại tự viết (chỉ render khi đang mở) để có hành vi bàn phím chuẩn:
 * Esc để đóng, giữ Tab bên trong, focus phần tử đầu tiên khi mở và trả focus khi đóng.
 * Dùng `display: contents` nên không ảnh hưởng bố cục.
 */
export function DialogA11y({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useDialogA11y(true, onClose, { containerRef: ref });
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}
