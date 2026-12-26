"use client";

import { X } from "lucide-react";
import { ModalFrame } from "@/components/ui/modal-frame";

const SHORTCUTS: [string, string][] = [
  ["Ctrl K  hoặc  /", "Tìm trang, ví, giao dịch"],
  ["N", "Thêm giao dịch"],
  ["[  và  ]", "Tháng trước / tháng sau"],
  ["Shift P", "Ẩn / hiện số tiền"],
  ["Ctrl B", "Thu gọn thanh bên"],
  ["?", "Mở bảng này"],
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <ModalFrame onClose={onClose} dismissOnBackdrop aria-labelledby="shortcuts-title" className="max-w-sm rounded-2xl border border-border bg-card p-5 shadow-2xl">
      <div className="flex items-center justify-between mb-3">
        <h2 id="shortcuts-title" className="text-base font-bold text-foreground">Phím tắt</h2>
        <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer">
          <X size={16} />
        </button>
      </div>
      <dl className="space-y-2.5">
        {SHORTCUTS.map(([keys, label]) => (
          <div key={keys} className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-foreground">{label}</dt>
            <dd><kbd className="px-2 py-1 rounded-md border border-border bg-muted text-xs font-semibold whitespace-pre">{keys}</kbd></dd>
          </div>
        ))}
      </dl>
    </ModalFrame>
  );
}
