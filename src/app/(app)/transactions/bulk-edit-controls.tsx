"use client";

import { useState } from "react";
import { toast } from "sonner";
import { bulkEditTransactions, undoBulkEdit } from "@/actions/bulk-edit";
import { bulkTag } from "@/actions/tags";

interface Props {
  ids: string[];
  categories: { id: string; name: string; type: string; icon: string | null }[];
  wallets: { id: string; name: string }[];
  labelNames: string[];
  onDone: () => void;
}

const SELECT = "min-w-0 flex-1 rounded-lg bg-slate-800 border border-white/20 text-slate-100 text-xs px-2 py-2 cursor-pointer disabled:opacity-60";

export function BulkEditControls({ ids, categories, wallets, labelNames, onDone }: Props) {
  const [busy, setBusy] = useState(false);

  async function apply(field: "categoryId" | "walletId", value: string | null, label: string) {
    setBusy(true);
    try {
      const res = await bulkEditTransactions(ids, field, value);
      if ("error" in res) return void toast.error(res.error);
      const skipped = res.skipped > 0 ? ` · bỏ qua ${res.skipped} (đã đúng sẵn, khác loại, chuyển khoản, sổ nợ hoặc trả góp)` : "";
      if (res.count === 0) return void toast.warning(`Không có giao dịch nào được đổi${skipped}`);
      toast.success(`Đã chuyển ${res.count} giao dịch sang "${label}"${skipped}`, {
        duration: 10_000,
        action: {
          label: "Hoàn tác",
          onClick: () => {
            undoBulkEdit(res.undo)
              .then((u) => ("error" in u ? toast.error(u.error) : toast.success(`Đã hoàn tác ${u.count} giao dịch`)))
              .catch(() => toast.error("Không thể hoàn tác"));
          },
        },
      });
      onDone();
    } catch {
      toast.error("Không thể sửa giao dịch. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  async function addLabel(name: string) {
    setBusy(true);
    try {
      const res = await bulkTag(ids, name, "add");
      if ("error" in res) return void toast.error(res.error);
      if (res.ids.length === 0) return void toast.warning("Các giao dịch đã có nhãn này");
      toast.success(`Đã gắn #${name} cho ${res.ids.length} giao dịch`, {
        duration: 10_000,
        action: {
          label: "Hoàn tác",
          onClick: () => {
            bulkTag(res.ids, name, "remove")
              .then((u) => ("error" in u ? toast.error(u.error) : toast.success("Đã gỡ nhãn")))
              .catch(() => toast.error("Không thể hoàn tác"));
          },
        },
      });
      onDone();
    } catch {
      toast.error("Không thể gắn nhãn. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  const group = (type: string, label: string) => (
    <optgroup label={label}>
      {categories.filter((c) => c.type === type).map((c) => (
        <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
      ))}
    </optgroup>
  );
  return (
    <div className="flex flex-wrap sm:flex-nowrap gap-2 w-full">
      <select
        aria-label="Đổi danh mục các giao dịch đã chọn"
        className={SELECT}
        disabled={busy}
        value=""
        onChange={(e) => apply("categoryId", e.target.value, categories.find((c) => c.id === e.target.value)?.name ?? "")}
      >
        <option value="">Đổi danh mục...</option>
        {group("EXPENSE", "Chi tiêu")}
        {group("INCOME", "Thu nhập")}
      </select>
      <select
        aria-label="Đổi ví các giao dịch đã chọn"
        className={SELECT}
        disabled={busy}
        value=""
        onChange={(e) => {
          const id = e.target.value === "NONE" ? null : e.target.value;
          apply("walletId", id, id ? wallets.find((w) => w.id === id)?.name ?? "" : "Không gắn ví");
        }}
      >
        <option value="">Đổi ví...</option>
        {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        <option value="NONE">Không gắn ví</option>
      </select>
      {labelNames.length > 0 && (
        <select aria-label="Gắn nhãn các giao dịch đã chọn" className={SELECT} disabled={busy} value="" onChange={(e) => addLabel(e.target.value)}>
          <option value="">Gắn nhãn...</option>
          {labelNames.map((n) => <option key={n} value={n}>#{n}</option>)}
        </select>
      )}
    </div>
  );
}
