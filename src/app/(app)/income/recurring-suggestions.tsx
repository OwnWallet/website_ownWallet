"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Repeat, Plus, Check, X, Loader2 } from "lucide-react";
import { createCashFlowSource } from "@/actions/cash-flow";
import { formatCurrency, formatDate } from "@/lib/utils";
import { FREQUENCY_LABEL } from "@/lib/recurring-detector";
import type { RecurringPatternDTO } from "@/lib/recurring-db";

export type RecurringItem = RecurringPatternDTO & {
  tracked: boolean;
  categoryName: string | null;
  daysUntil: number;
};

const DISMISSED_KEY = "ownwallet:recurring-dismissed";

function readDismissed(): string[] {
  try {
    const raw = localStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function dueLabel(days: number): string {
  if (days < 0) return `quá ${Math.abs(days)} ngày`;
  if (days === 0) return "hôm nay";
  if (days === 1) return "ngày mai";
  return `còn ${days} ngày`;
}

export function RecurringSuggestions({ items }: { items: RecurringItem[] }) {
  const router = useRouter();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDismissed(readDismissed());
  }, []);

  const visible = items.filter((i) => !i.tracked && !dismissed.includes(i.key));
  if (visible.length === 0) return null;

  function dismiss(key: string) {
    const next = [...new Set([...dismissed, key])];
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      // localStorage không khả dụng — chỉ ẩn trong phiên hiện tại
    }
  }

  async function track(item: RecurringItem) {
    if (pendingKey) return;
    setPendingKey(item.key);
    const isSalary = /\b(LUONG|SALARY|PAYROLL)\b/.test(item.key);
    const fd = new FormData();
    fd.set("name", item.label);
    fd.set("amount", String(item.typicalAmount));
    fd.set("type", item.type === "INCOME" && isSalary ? "SALARY" : "OTHER");
    fd.set("frequency", item.frequency);
    if (item.dayOfMonth) fd.set("dayOfMonth", String(item.dayOfMonth));
    fd.set("nextExpectedDate", item.nextExpectedDate);
    fd.set("isActive", "true");
    if (item.walletId) fd.set("walletId", item.walletId);
    if (item.categoryId) fd.set("categoryId", item.categoryId);
    fd.set(
      "note",
      item.type === "EXPENSE" ? "[BILL] Tự phát hiện từ lịch sử giao dịch" : "Tự phát hiện từ lịch sử giao dịch"
    );
    try {
      const res = await createCashFlowSource(fd);
      if (res && "error" in res && res.error) {
        toast.error("Không thể tạo khoản định kỳ. Vui lòng thử lại.");
        return;
      }
      toast.success(`Đã thêm "${item.label}" vào dòng tiền định kỳ`);
      startTransition(() => router.refresh());
    } catch {
      toast.error("Không thể tạo khoản định kỳ. Vui lòng thử lại.");
    } finally {
      setPendingKey(null);
    }
  }

  return (
    <section className="p-5 rounded-2xl border border-border bg-card shadow-xs space-y-4" aria-labelledby="recurring-detected-title">
      <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
        <div className="min-w-0">
          <h3 id="recurring-detected-title" className="font-bold text-base text-foreground flex items-center gap-2">
            <Repeat size={18} className="text-sky-600 shrink-0" />
            <span>Khoản lặp lại phát hiện tự động</span>
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            Tìm từ lịch sử giao dịch của bạn — bấm “Theo dõi” để thêm vào kế hoạch dòng tiền và được nhắc trước ngày đến hạn.
          </p>
        </div>
      </div>

      <ul className="divide-y divide-border">
        {visible.map((item) => {
          const isIncome = item.type === "INCOME";
          const overdue = item.daysUntil < 0;
          const pending = pendingKey === item.key;
          return (
            <li key={item.key} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate min-w-0" title={item.label}>
                    {isIncome ? "↘︎ " : "↗︎ "}
                    {item.label}
                  </p>
                  <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
                    {FREQUENCY_LABEL[item.frequency]}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  <span className={isIncome ? "text-income font-semibold whitespace-nowrap" : "text-expense font-semibold whitespace-nowrap"}>
                    {isIncome ? "+" : "−"}
                    {formatCurrency(item.typicalAmount)}
                  </span>
                  {item.amountVaries && (
                    <span> (dao động {formatCurrency(item.minAmount)} – {formatCurrency(item.maxAmount)})</span>
                  )}
                  {item.categoryName && <span> · {item.categoryName}</span>}
                  <span> · {item.occurrences} lần gần đây</span>
                </p>
                <p className={`text-xs mt-0.5 ${overdue ? "text-rose-700 font-semibold" : "text-muted-foreground"}`}>
                  Dự kiến lần tới: {formatDate(item.nextExpectedDate)} ({dueLabel(item.daysUntil)})
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => track(item)}
                  disabled={pendingKey !== null}
                  className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer min-h-9"
                >
                  {pending ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                  <span>Theo dõi</span>
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(item.key)}
                  className="p-2 rounded-xl border border-border text-muted-foreground hover:text-foreground hover:bg-slate-50 cursor-pointer min-h-9 min-w-9 inline-flex items-center justify-center"
                  aria-label={`Bỏ qua ${item.label}`}
                  title="Bỏ qua (không gợi ý nữa)"
                >
                  <X size={14} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {items.some((i) => i.tracked) && (
        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
          <Check size={12} className="text-emerald-600 shrink-0" />
          {items.filter((i) => i.tracked).length} khoản lặp lại khác đã có trong danh sách dòng tiền định kỳ.
        </p>
      )}
    </section>
  );
}
