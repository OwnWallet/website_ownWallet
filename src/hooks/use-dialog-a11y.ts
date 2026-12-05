"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute("inert") && el.getClientRects().length > 0
  );
}

/**
 * Hành vi bàn phím chuẩn cho hộp thoại tự viết (modal, drawer):
 * - Esc để đóng
 * - Giữ Tab / Shift+Tab bên trong hộp thoại (focus trap)
 * - Khi mở: focus phần tử đầu tiên (hoặc `initialFocusRef`)
 * - Khi đóng: trả focus về phần tử đã mở hộp thoại
 */
export function useDialogA11y(
  open: boolean,
  onClose: () => void,
  options: { containerRef: RefObject<HTMLElement | null>; initialFocusRef?: RefObject<HTMLElement | null> }
) {
  const { containerRef, initialFocusRef } = options;
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const container = containerRef.current;

    const raf = requestAnimationFrame(() => {
      const target = initialFocusRef?.current ?? (container ? focusableIn(container)[0] : null);
      (target ?? container)?.focus();
    });

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !container) return;
      const items = focusableIn(container);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !container.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKeyDown);
      // Trả focus về nút đã mở hộp thoại (nếu nó còn trong trang)
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
  }, [open, containerRef, initialFocusRef]);
}

/** true khi media query khớp (VD màn hình desktop) — an toàn với SSR (mặc định false) */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", cb);
      return () => mql.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
