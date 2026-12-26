"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { createGroupExpense } from "@/actions/debt-people";
import { ModalShell, fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { splitGroup } from "@/lib/group-split";
import { sumMoney, toCents } from "@/lib/money";
import { cn, formatCurrency, toVNDateInputValue } from "@/lib/utils";

interface Row {
  key: number;
  name: string;
  paid: number;
  weight: number;
  amount: number;
}
type Mode = "EQUAL" | "RATIO" | "AMOUNT";
const MODES: { key: Mode; label: string }[] = [
  { key: "EQUAL", label: "Chia đều" },
  { key: "RATIO", label: "Theo tỷ lệ" },
  { key: "AMOUNT", label: "Theo số tiền" },
];

export interface SplitOptions {
  wallets: { id: string; name: string }[];
  categories: { id: string; name: string; icon?: string | null }[];
  /** Gợi ý tên người đã có trong sổ nợ */
  people: string[];
}

export function GroupSplitButton(props: SplitOptions) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border bg-card text-xs font-bold hover:bg-muted cursor-pointer">
        <Users size={14} aria-hidden="true" /> Chia tiền nhóm
      </button>
      {open && <GroupSplitDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function GroupSplitDialog({ wallets, categories, people, onClose }: SplitOptions & { onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<Mode>("EQUAL");
  const [walletId, setWalletId] = useState(wallets[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState("");
  const [at, setAt] = useState(toVNDateInputValue());
  const [rows, setRows] = useState<Row[]>([
    { key: 0, name: "Tôi", paid: 0, weight: 1, amount: 0 },
    { key: 1, name: "", paid: 0, weight: 1, amount: 0 },
  ]);
  const change = (key: number, patch: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const input = rows.map((r) => ({ name: r.name, paid: r.paid, weight: mode === "EQUAL" ? 1 : mode === "RATIO" ? r.weight : r.amount }));
  const split = splitGroup(input);
  const mismatch = mode === "AMOUNT" && toCents(sumMoney(rows.map((r) => r.amount))) !== toCents(split.total);
  const ready = split.total > 0 && !mismatch && input.some((p) => p.weight > 0);
  const label = (i: number) => (i === 0 ? "Bạn" : rows[i].name.trim() || `Người ${i + 1}`);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return void toast.warning(mismatch ? "Tổng phần của từng người phải bằng tổng tiền" : "Nhập số tiền đã trả");
    startTransition(async () => {
      const res = await createGroupExpense({ title, recordedAt: at, walletId, categoryId, people: input });
      if ("error" in res) toast.error(res.error);
      else {
        toast.success(res.message);
        onClose();
      }
    });
  };

  return (
    <ModalShell title="Chia tiền nhóm" icon={<Users size={18} className="shrink-0 text-primary" />} onClose={onClose} maxWidth="max-w-2xl">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
          <div>
            <label className={labelClass} htmlFor="gs-title">Khoản chi</label>
            <input id="gs-title" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Ăn tối Đà Lạt" className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="gs-date">Ngày</label>
            <input id="gs-date" type="date" required value={at} onChange={(e) => setAt(e.target.value)} className={fieldClass} />
          </div>
        </div>

        <div className="flex flex-wrap gap-1 rounded-xl border border-border p-1" role="group" aria-label="Cách chia">
          {MODES.map((m) => (
            <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => setMode(m.key)}
              className={cn("rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer", mode === m.key ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {m.label}
            </button>
          ))}
        </div>

        <datalist id="gs-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
        <ul className="space-y-3">
          {rows.map((r, i) => (
            <li key={r.key} className="rounded-xl border border-border p-3">
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <label className={labelClass} htmlFor={`gs-name-${r.key}`}>{i === 0 ? "Bạn" : "Tên"}</label>
                  <input id={`gs-name-${r.key}`} required readOnly={i === 0} list={i === 0 ? undefined : "gs-people"} maxLength={100} value={r.name} onChange={(e) => change(r.key, { name: e.target.value })} className={cn(fieldClass, i === 0 && "bg-muted")} />
                </div>
                {i > 0 && rows.length > 2 && (
                  <button type="button" aria-label={`Bỏ ${label(i)}`} onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))} className="p-3 rounded-lg text-muted-foreground hover:text-rose-600 cursor-pointer">
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelClass} htmlFor={`gs-paid-${r.key}`}>Đã trả (₫)</label>
                  <SmartCurrencyInput id={`gs-paid-${r.key}`} value={r.paid || undefined} onChangeValue={(paid) => change(r.key, { paid })} placeholder="0" />
                </div>
                {mode === "EQUAL" ? (
                  <p className="self-end pb-2.5 text-sm">Phần phải chịu: <strong className="tabular-nums">{formatCurrency(split.shares[i])}</strong></p>
                ) : mode === "RATIO" ? (
                  <div>
                    <label className={labelClass} htmlFor={`gs-weight-${r.key}`}>Số phần ({formatCurrency(split.shares[i])})</label>
                    <input id={`gs-weight-${r.key}`} type="number" min={0} max={1000} step="any" value={r.weight} onChange={(e) => change(r.key, { weight: Math.max(0, Number(e.target.value) || 0) })} className={fieldClass} />
                  </div>
                ) : (
                  <div>
                    <label className={labelClass} htmlFor={`gs-amount-${r.key}`}>Phần phải chịu (₫)</label>
                    <SmartCurrencyInput id={`gs-amount-${r.key}`} value={r.amount || undefined} onChangeValue={(amount) => change(r.key, { amount })} placeholder="0" />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
        <button type="button" disabled={rows.length >= 30} onClick={() => setRows((list) => [...list, { key: Math.max(...list.map((r) => r.key)) + 1, name: "", paid: 0, weight: 1, amount: 0 }])}
          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-border text-sm font-semibold hover:bg-muted cursor-pointer disabled:opacity-60">
          <Plus size={15} aria-hidden="true" /> Thêm người
        </button>

        {split.total > 0 && (
          <div className="rounded-xl bg-muted px-3.5 py-3 text-sm space-y-1" aria-live="polite">
            <p>Tổng {formatCurrency(split.total)}</p>
            {mismatch ? (
              <p className="text-rose-700">Phần của từng người đang cộng lại {formatCurrency(sumMoney(rows.map((r) => r.amount)))}, cần bằng tổng.</p>
            ) : (
              split.transfers.map((x) => (
                <p key={`${x.from}-${x.to}`}>{label(x.from)} chuyển cho {x.to === 0 ? "bạn" : label(x.to)} <strong className="tabular-nums">{formatCurrency(x.amount)}</strong></p>
              ))
            )}
          </div>
        )}

        {rows[0].paid > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass} htmlFor="gs-wallet">Bạn trả từ ví</label>
              <select id="gs-wallet" value={walletId} onChange={(e) => setWalletId(e.target.value)} className={fieldClass}>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                <option value="">Không chọn ví</option>
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="gs-cat">Danh mục phần của bạn</label>
              <select id="gs-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className={fieldClass}>
                <option value="">Chọn danh mục</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.icon} {c.name}</option>)}
              </select>
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Chỉ phần liên quan đến bạn được lưu vào sổ nợ. Phần người khác trả thay bạn chưa tính vào chi tiêu.</p>

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-border text-sm font-semibold hover:bg-muted cursor-pointer">Hủy</button>
          <button type="submit" disabled={pending} className="btn-primary px-4 py-2.5 text-sm disabled:opacity-60">{pending ? "Đang lưu..." : "Lưu"}</button>
        </div>
      </form>
    </ModalShell>
  );
}
