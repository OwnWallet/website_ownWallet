"use client";

import { cleanTag } from "@/lib/import-tags";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Camera, Loader2, X } from "lucide-react";
import { getCategoryTags } from "@/lib/constants";
import { compressImage } from "@/components/ui/evidence-upload";
import { EvidenceModal } from "@/components/ui/evidence-modal";
import { isSafeEvidenceDataUrl } from "@/lib/evidence";

/** Dung lượng file gốc tối đa trước khi nén (giống EvidenceUpload) */
const MAX_SOURCE_IMAGE_BYTES = 15 * 1024 * 1024;
/** Định dạng ảnh raster được nhận — SVG bị chặn vì có thể chứa script */
const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"];

export { cleanTag };

// ─────────────────────────────────────────────────────────────────────────────
// Ô Tag chi tiết
// ─────────────────────────────────────────────────────────────────────────────

export function RowTagCell({
  id,
  tag,
  categoryName,
  recentTags = [],
  onChange,
}: {
  id: string;
  tag: string;
  categoryName: string;
  /** Tag người dùng hay dùng (từ lịch sử giao dịch) */
  recentTags?: string[];
  onChange: (tag: string) => void;
}) {
  // Gõ tới đâu cập nhật dòng tới đó (không cần bấm "Lưu"); chỉ làm sạch khi rời ô / Enter.
  // Nhờ vậy click sang ô khác hay nhấn Tab không bao giờ làm mất chữ vừa gõ.
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = `row-tag-list-${id}`;

  const query = normalizeTagKey(tag);
  const categoryTags = getCategoryTags(categoryName);
  const filterTags = (tags: string[], exclude: Set<string>) =>
    tags.filter((t) => {
      const key = normalizeTagKey(t);
      if (exclude.has(key) || key === query) return false;
      return !query || key.includes(query);
    });
  const catSuggestions = filterTags(categoryTags, new Set()).slice(0, 6);
  const recentSuggestions = filterTags(recentTags, new Set(catSuggestions.map(normalizeTagKey))).slice(0, 6);
  const flat = [...catSuggestions, ...recentSuggestions];

  const pick = (value: string) => {
    onChange(cleanTag(value));
    setOpen(false);
    setActive(-1);
  };

  const renderGroup = (label: string, tags: string[], offset: number) =>
    tags.length > 0 && (
      <div className="px-2 pt-1.5 pb-1">
        <div className="text-xs font-semibold text-slate-600 mb-1">{label}</div>
        <div className="flex flex-wrap gap-1">
          {tags.map((s, i) => (
            <button
              key={s}
              type="button"
              id={`${listId}-${offset + i}`}
              role="option"
              aria-selected={active === offset + i}
              // Giữ focus ở ô nhập → chọn 1 chạm, không bị blur đóng danh sách trước khi click
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s)}
              className={`rounded-md border px-1.5 py-0.5 text-xs font-medium cursor-pointer ${
                active === offset + i
                  ? "border-orange-400 bg-orange-100 text-orange-900"
                  : "border-slate-300 bg-white text-slate-800 hover:border-orange-300 hover:bg-orange-50"
              }`}
            >
              #{s}
            </button>
          ))}
        </div>
      </div>
    );

  return (
    <div className="relative w-[170px] max-w-full">
      <div className="flex items-center rounded-md border border-border-strong bg-card focus-within:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500/15">
        <span className="pl-1.5 text-xs font-bold text-orange-700" aria-hidden="true">
          #
        </span>
        <input
          id={`row-tag-${id}`}
          type="text"
          value={tag}
          maxLength={60}
          placeholder="Nhập tag..."
          autoComplete="off"
          role="combobox"
          aria-label="Tag chi tiết"
          aria-expanded={open && flat.length > 0}
          aria-controls={listId}
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            setActive(-1);
            const clean = cleanTag(tag);
            if (clean !== tag) onChange(clean);
          }}
          onChange={(e) => {
            // Chỉ chặn ngoặc vuông (phá định dạng "[Tag: ...]"); làm sạch phần còn lại khi rời ô
            onChange(e.target.value.replace(/[[\]]/g, "").slice(0, 60));
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && flat.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => (i + 1) % flat.length);
            } else if (e.key === "ArrowUp" && flat.length > 0) {
              e.preventDefault();
              setActive((i) => (i <= 0 ? flat.length - 1 : i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open && active >= 0 && flat[active]) pick(flat[active]);
              else pick(tag);
            } else if (e.key === "Escape") {
              setOpen(false);
              setActive(-1);
            }
          }}
          className="w-full min-w-0 bg-transparent px-1 py-1 text-xs text-foreground outline-none placeholder:text-slate-500"
        />
        {tag && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange("")}
            className="shrink-0 mr-0.5 rounded p-0.5 text-slate-600 hover:bg-slate-100 hover:text-rose-700 cursor-pointer"
            title="Xóa tag"
            aria-label="Xóa tag"
          >
            <X size={12} />
          </button>
        )}
      </div>
      {open && flat.length > 0 && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 top-full z-30 mt-1 w-[240px] max-w-[80vw] max-h-56 overflow-y-auto rounded-lg border border-border-strong bg-card shadow-md"
        >
          {renderGroup("Theo danh mục", catSuggestions, 0)}
          {renderGroup("Bạn hay dùng", recentSuggestions, catSuggestions.length)}
        </div>
      )}
    </div>
  );
}

/** So khớp tag không phân biệt hoa thường / dấu */
function normalizeTagKey(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/đ/g, "d")
    .replace(/^#+/, "")
    .replace(/\s+/g, " ")
    .trim();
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
      if (!isSafeEvidenceDataUrl(dataUrl)) {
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
