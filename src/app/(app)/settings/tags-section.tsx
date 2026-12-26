"use client";

import { useState } from "react";
import { Tags, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { deleteTag, updateTag } from "@/actions/tags";

type TagRow = { id: string; name: string; color: string };

function Row({ tag, others }: { tag: TagRow; others: string[] }) {
  const [name, setName] = useState(tag.name);
  const [color, setColor] = useState(tag.color);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const merges = others.some((o) => o.toLowerCase() === name.trim().toLowerCase());

  async function run(action: () => Promise<{ error: string } | { count: number }>, done: string) {
    setBusy(true);
    const res = await action().catch(() => ({ error: "Không thể lưu. Vui lòng thử lại." }));
    setBusy(false);
    if ("error" in res) toast.error(res.error);
    else toast.success(done);
  }

  return (
    <li className="flex flex-wrap items-center gap-2 py-2.5">
      <input type="color" aria-label={`Màu nhãn ${tag.name}`} value={color} onChange={(e) => setColor(e.target.value)} className="w-8 h-8 p-0.5 rounded-lg border border-border cursor-pointer" />
      <input aria-label={`Tên nhãn ${tag.name}`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} className="form-input flex-1 min-w-32 py-1.5" />
      {(name !== tag.name || color !== tag.color) && (
        <button type="button" disabled={busy} onClick={() => run(() => updateTag(tag.id, { name, color }), merges ? "Đã gộp hai nhãn" : "Đã lưu nhãn")} className="btn-primary py-1.5 px-3 text-xs">
          {merges ? "Gộp vào nhãn này" : "Lưu"}
        </button>
      )}
      {confirming ? (
        <button type="button" disabled={busy} onClick={() => run(() => deleteTag(tag.id), "Đã xóa nhãn")} className="py-1.5 px-3 text-xs font-semibold rounded-lg bg-rose-600 text-white cursor-pointer">
          Xóa khỏi mọi giao dịch
        </button>
      ) : (
        <button type="button" aria-label={`Xóa nhãn ${tag.name}`} onClick={() => setConfirming(true)} className="p-2 text-muted-foreground hover:text-rose-600 cursor-pointer">
          <Trash2 size={15} />
        </button>
      )}
    </li>
  );
}

export function TagsSection({ tags }: { tags: TagRow[] }) {
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Tags size={18} className="text-primary" />
        <h2 className="text-lg font-bold">Nhãn</h2>
      </div>
      <div className="card">
        {tags.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Chưa có nhãn nào. Gõ nhãn khi thêm giao dịch, ví dụ #DuLichDaLat, để gom chi tiêu của một chuyến đi hay dự án.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {tags.map((t) => (
              <Row key={`${t.id}-${t.name}-${t.color}`} tag={t} others={tags.filter((o) => o.id !== t.id).map((o) => o.name)} />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
