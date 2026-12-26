"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { toast } from "sonner";
import { mergeCategory, updateCategory } from "@/actions/settings";
import { ModalFrame } from "@/components/ui/modal-frame";

interface Category {
  id: string;
  name: string;
  type: string;
  color: string;
  icon: string | null;
  isHidden: boolean;
}

export function CategoryEditDialog({ category, categories, onClose }: { category: Category; categories: Category[]; onClose: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [targetId, setTargetId] = useState("");
  const mergeTargets = categories.filter((c) => c.type === category.type && c.id !== category.id);
  const target = mergeTargets.find((c) => c.id === targetId);

  async function run(action: () => Promise<string | undefined>, success: string) {
    setBusy(true);
    try {
      const error = await action();
      if (error) return void toast.error(error);
      toast.success(success);
      router.refresh();
      onClose();
    } catch {
      toast.error("Không thể lưu. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalFrame
      onClose={onClose}
      aria-labelledby="category-edit-title"
      className="max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="category-edit-title" className="text-base font-bold text-foreground">Sửa danh mục</h2>
        <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer">
          <X size={16} />
        </button>
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          run(async () => (await updateCategory(category.id, fd)).error, "Đã lưu danh mục");
        }}
      >
        <div>
          <label htmlFor="edit-category-name" className="form-label">Tên</label>
          <input id="edit-category-name" name="name" required maxLength={50} defaultValue={category.name} className="form-input" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="edit-category-icon" className="form-label">Biểu tượng</label>
            <input id="edit-category-icon" name="icon" maxLength={10} defaultValue={category.icon ?? ""} className="form-input" />
          </div>
          <div>
            <label htmlFor="edit-category-color" className="form-label">Màu</label>
            <input id="edit-category-color" name="color" type="color" defaultValue={category.color} className="form-input h-10 p-1 cursor-pointer" />
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm text-foreground cursor-pointer">
          <input type="checkbox" name="isHidden" defaultChecked={category.isHidden} className="mt-1 accent-primary" />
          <span>Ẩn khỏi ô chọn danh mục<span className="block text-xs text-muted-foreground">Giao dịch cũ và báo cáo giữ nguyên.</span></span>
        </label>
        <button type="submit" disabled={busy} className="btn-primary w-full py-2 text-sm disabled:opacity-60">Lưu thay đổi</button>
      </form>

      {category.type !== "DEBT" && mergeTargets.length > 0 && (
        <div className="space-y-2 border-t border-border pt-4">
          <label htmlFor="merge-category" className="form-label">Gộp vào danh mục khác</label>
          <select id="merge-category" value={targetId} onChange={(e) => setTargetId(e.target.value)} className="form-input">
            <option value="">-- Chọn danh mục nhận --</option>
            {mergeTargets.map((c) => (
              <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
            ))}
          </select>
          {target && (
            <>
              <p className="text-xs text-rose-700">
                Mọi giao dịch, ngân sách và gói đăng ký của &ldquo;{category.name}&rdquo; sẽ chuyển sang &ldquo;{target.name}&rdquo;, hạn mức ngân
                sách được cộng lại, rồi &ldquo;{category.name}&rdquo; bị xóa. Không hoàn tác được.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const res = await mergeCategory(category.id, target.id);
                    return "error" in res ? res.error : undefined;
                  }, `Đã gộp vào "${target.name}"`)
                }
                className="w-full py-2 rounded-lg text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer disabled:opacity-60"
              >
                Gộp và xóa &ldquo;{category.name}&rdquo;
              </button>
            </>
          )}
        </div>
      )}
    </ModalFrame>
  );
}
