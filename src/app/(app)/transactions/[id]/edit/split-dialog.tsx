"use client";

import { useState } from "react";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { splitTransaction } from "@/actions/split";
import { ModalFrame } from "@/components/ui/modal-frame";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { subMoney, sumMoney } from "@/lib/money";
import { validateSplit } from "@/lib/split";
import { formatCurrency } from "@/lib/utils";

interface Row {
  key: number;
  amount: number | string;
  categoryId: string;
  note: string;
  forOther: boolean;
  person: string;
}

interface Props {
  transaction: { id: string; amount: number; type: string; categoryId: string; note: string };
  categories: { id: string; name: string; type: string; icon: string | null }[];
  onClose: () => void;
  onDone: () => void;
}

export function SplitDialog({ transaction, categories, onClose, onDone }: Props) {
  const [rows, setRows] = useState<Row[]>([
    { key: 0, amount: transaction.amount, categoryId: transaction.categoryId, note: transaction.note, forOther: false, person: "" },
    { key: 1, amount: "", categoryId: "", note: transaction.note, forOther: false, person: "" },
  ]);
  const [saving, setSaving] = useState(false);
  const options = categories.filter((c) => c.type === transaction.type);

  // Phần đầu luôn là phần còn lại, nên tổng không thể lệch
  const others = sumMoney(rows.slice(1).map((r) => Number(r.amount) || 0));
  const first = subMoney(transaction.amount, others);
  const problem = validateSplit(transaction.amount, [first, ...rows.slice(1).map((r) => Number(r.amount) || 0)]);
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save() {
    if (rows.some((r) => (r.forOther ? !r.person.trim() : !r.categoryId))) return void toast.warning("Chọn danh mục hoặc nhập tên người cho mọi phần");
    setSaving(true);
    try {
      const res = await splitTransaction(
        transaction.id,
        rows.map((r, i) => ({
          amount: i === 0 ? first : Number(r.amount),
          categoryId: r.forOther ? "" : r.categoryId,
          note: r.note,
          person: r.forOther ? r.person : "",
        }))
      );
      if ("error" in res) return void toast.error(res.error);
      toast.success(`Đã tách thành ${res.count} giao dịch`);
      onDone();
    } catch {
      toast.error("Không thể tách giao dịch. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalFrame onClose={onClose} aria-labelledby="split-title" className="max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl">
      <div className="flex items-center justify-between gap-2 mb-1">
        <h2 id="split-title" className="text-base font-bold text-foreground">Tách hóa đơn {formatCurrency(transaction.amount)}</h2>
        <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer">
          <X size={16} />
        </button>
      </div>
      <p className="text-xs text-muted-foreground mb-4">Các thay đổi chưa lưu ở form bên ngoài sẽ không được áp dụng.</p>
      <div className="space-y-3">
        {rows.map((r, i) => (
          <div key={r.key} className="rounded-xl border border-border p-3 space-y-2">
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <label htmlFor={`split-amount-${r.key}`} className="form-label">{i === 0 ? "Phần còn lại" : `Phần ${i + 1}`}</label>
                {i === 0 ? (
                  <p id={`split-amount-${r.key}`} className={`py-2 text-lg font-bold tabular-nums ${first > 0 ? "text-foreground" : "text-rose-700"}`}>{formatCurrency(first)}</p>
                ) : (
                  <SmartCurrencyInput id={`split-amount-${r.key}`} value={r.amount} onChangeValue={(v) => update(r.key, { amount: v })} className="form-input" />
                )}
              </div>
              {rows.length > 2 && i > 0 && (
                <button type="button" aria-label={`Bỏ phần ${i + 1}`} onClick={() => setRows(rows.filter((x) => x.key !== r.key))} className="mt-7 p-2 text-muted-foreground hover:text-rose-600 cursor-pointer">
                  <Trash2 size={15} />
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {r.forOther ? (
                <input aria-label="Trả hộ ai" value={r.person} onChange={(e) => update(r.key, { person: e.target.value })} placeholder="Trả hộ ai?" maxLength={100} className="form-input" />
              ) : (
                <select aria-label="Danh mục" value={r.categoryId} onChange={(e) => update(r.key, { categoryId: e.target.value })} className="form-input">
                  <option value="">-- Danh mục --</option>
                  {options.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
                </select>
              )}
              <input aria-label="Ghi chú" value={r.note} onChange={(e) => update(r.key, { note: e.target.value })} maxLength={200} placeholder="Ghi chú" className="form-input" />
            </div>
            {i > 0 && transaction.type === "EXPENSE" && (
              <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                <input type="checkbox" checked={r.forOther} onChange={(e) => update(r.key, { forOther: e.target.checked })} className="accent-primary" />
                Trả hộ người khác, ghi vào nợ phải thu
              </label>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-4">
        <button
          type="button"
          onClick={() => setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, amount: "", categoryId: "", note: transaction.note, forOther: false, person: "" }])}
          className="btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1"
        >
          <Plus size={14} /> Thêm phần
        </button>
        {problem && <span className="text-xs text-muted-foreground">{problem}</span>}
        <button type="button" disabled={saving || Boolean(problem)} onClick={save} className="btn-primary ml-auto py-2 px-4 text-sm disabled:opacity-60 inline-flex items-center gap-1.5">
          {saving && <Loader2 size={14} className="animate-spin" />} Tách
        </button>
      </div>
    </ModalFrame>
  );
}
