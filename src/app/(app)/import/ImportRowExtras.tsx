"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Loader2, Tag as TagIcon, X } from "lucide-react";
import { getCategoryTags } from "@/lib/constants";
import { compressImage } from "@/components/ui/evidence-upload";
import { EvidenceModal } from "@/components/ui/evidence-modal";

/** Dung lượng file gốc tối đa trước khi nén (giống EvidenceUpload) */
const MAX_SOURCE_IMAGE_BYTES = 15 * 1024 * 1024;
/** Định dạng ảnh raster được nhận — SVG bị chặn vì có thể chứa script */
const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"];

/** Làm sạch tag người dùng nhập: bỏ "#", ngoặc vuông, khoảng trắng thừa; tối đa 60 ký tự */
export function cleanTag(raw: string): string {
  return raw.replace(/^#+/, "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
}

// ─────────────────────────────────────────────────────────────────────────────
// Ô Tag chi tiết
// ─────────────────────────────────────────────────────────────────────────────

export function RowTagCell({
  id,
  tag,
  categoryName,
  onChange,
}: {
  id: string;
  tag: string;
  categoryName: string;
  onChange: (tag: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(tag);
  const suggestions = getCategoryTags(categoryName).filter((t) => t !== tag).slice(0, 8);

  const open = () => {
    setDraft(tag);
    setEditing(true);
  };
  const commit = (value: string) => {
    onChange(cleanTag(value));
    setEditing(false);
  };

  if (!editing) {
    return tag ? (
      <div className="inline-flex items-center gap-1 max-w-[160px] rounded-full border border-orange-200 bg-orange-50 pl-2 pr-1 py-0.5 text-[11px] font-semibold text-orange-800">
        <button type="button" onClick={open} className="truncate cursor-pointer" title="Đổi tag">
          #{tag}
        </button>
        <button
          type="button"
          onClick={() => onChange("")}
          className="shrink-0 rounded-full p-0.5 hover:bg-orange-100 cursor-pointer"
          title="Xóa tag"
          aria-label="Xóa tag"
        >
          <X size={11} />
        </button>
      </div>
    ) : (
      <button
        type="button"
        id={`row-tag-${id}`}
        onClick={open}
        className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:border-orange-300 hover:text-orange-700 cursor-pointer"
      >
        <TagIcon size={11} /> Gắn tag
      </button>
    );
  }

  return (
    <div className="min-w-[170px] max-w-[220px] space-y-1.5">
      <input
        id={`row-tag-${id}`}
        type="text"
        autoFocus
        value={draft}
        maxLength={60}
        placeholder="Nhập tag..."
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(draft);
          } else if (e.key === "Escape") {
            setEditing(false);
          }
        }}
        className="w-full rounded-md border border-border bg-card px-2 py-1 text-[11px] outline-none focus:border-primary"
      />
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => commit(s)}
              className="rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-800 cursor-pointer"
            >
              #{s}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => commit(draft)}
          className="rounded-md bg-orange-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-orange-700 cursor-pointer"
        >
          Lưu
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="rounded-md px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
        >
          Hủy
        </button>
        {tag && (
          <button
            type="button"
            onClick={() => commit("")}
            className="ml-auto rounded-md px-1.5 py-0.5 text-[10px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
          >
            ✕ Xóa
          </button>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Ô Ảnh hóa đơn (tối đa 1 ảnh / dòng, nén trên trình duyệt — không cần API key)
// ─────────────────────────────────────────────────────────────────────────────

export function RowEvidenceCell({
  id,
  value,
  title,
  onChange,
}: {
  id: string;
  value: string | null;
  title: string;
  onChange: (url: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState(false);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) {
      toast.error("Chỉ nhận ảnh JPG, PNG, WEBP, GIF hoặc HEIC (không nhận SVG).");
      return;
    }
    if (file.size > MAX_SOURCE_IMAGE_BYTES) {
      toast.error("Dung lượng ảnh tối đa là 15MB");
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await compressImage(file);
      if (!/^data:image\/(jpeg|jpg|png|webp|gif|heic|heif);base64,/.test(dataUrl)) {
        toast.error("Không đọc được ảnh này, vui lòng chọn ảnh khác.");
        return;
      }
      onChange(dataUrl);
    } catch {
      toast.error("Không thể xử lý ảnh, vui lòng thử ảnh khác.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFile(e.dataTransfer.files?.[0]);
      }}
      className={`rounded-lg transition-colors ${dragging ? "bg-orange-50 ring-2 ring-orange-300" : ""}`}
    >
      <input
        ref={inputRef}
        id={`row-evidence-${id}`}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES.join(",")}
        className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      {busy ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-slate-600">
          <Loader2 size={12} className="animate-spin" /> Đang nén…
        </span>
      ) : value ? (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPreview(true)}
            className="h-10 w-10 shrink-0 overflow-hidden rounded-md border border-border cursor-zoom-in"
            title="Xem ảnh"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh data URL cục bộ, không qua next/image */}
            <img src={value} alt="Ảnh hóa đơn" className="h-full w-full object-cover" />
          </button>
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="text-[10px] font-semibold text-orange-700 hover:underline cursor-pointer text-left"
            >
              Đổi ảnh
            </button>
            <button
              type="button"
              onClick={() => onChange(null)}
              className="text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer text-left"
            >
              ✕ Xóa
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-dashed border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:border-orange-300 hover:text-orange-700 cursor-pointer"
          title="Chọn hoặc kéo thả 1 ảnh hóa đơn / biên lai"
        >
          <Camera size={12} /> Thêm ảnh
        </button>
      )}
      <EvidenceModal isOpen={preview} onClose={() => setPreview(false)} imageUrl={value} title="Ảnh hóa đơn" subtitle={title} />
    </div>
  );
}
