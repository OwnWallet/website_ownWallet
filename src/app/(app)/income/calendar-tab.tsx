"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CashEvent } from "@/lib/cash-projection";
import { sumMoney } from "@/lib/money";
import { cn, formatCurrency, formatAxisMoney } from "@/lib/utils";

const WEEKDAYS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const pad = (n: number) => String(n).padStart(2, "0");

export function CalendarTab({ events, today }: { events: CashEvent[]; today: string }) {
  const [year0, month0] = today.split("-").map(Number);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  const first = new Date(Date.UTC(year0, month0 - 1 + offset, 1));
  const prefix = `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}`;
  const daysInMonth = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const inMonth = events.filter((e) => e.day.startsWith(prefix));
  const shown = selected ? inMonth.filter((e) => e.day === selected) : inMonth;
  const total = (sign: 1 | -1) => sumMoney(inMonth.filter((e) => e.amount * sign > 0).map((e) => e.amount));

  const go = (delta: number) => {
    setOffset(offset + delta);
    setSelected(null);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5">
      <section className="card min-w-0" aria-label="Lịch dòng tiền">
        <div className="flex items-center justify-between gap-2 mb-4">
          <button type="button" aria-label="Tháng trước" disabled={offset === 0} onClick={() => go(-1)} className="p-2 rounded-lg hover:bg-muted disabled:opacity-30 cursor-pointer">
            <ChevronLeft size={18} />
          </button>
          <h2 className="font-bold text-foreground">Tháng {first.getUTCMonth() + 1}/{first.getUTCFullYear()}</h2>
          <button type="button" aria-label="Tháng sau" disabled={offset === 11} onClick={() => go(1)} className="p-2 rounded-lg hover:bg-muted disabled:opacity-30 cursor-pointer">
            <ChevronRight size={18} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted-foreground mb-1">
          {WEEKDAYS.map((d) => <span key={d}>{d}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = `${prefix}-${pad(i + 1)}`;
            const list = inMonth.filter((e) => e.day === day);
            const into = sumMoney(list.filter((e) => e.amount > 0).map((e) => e.amount));
            const out = -sumMoney(list.filter((e) => e.amount < 0).map((e) => e.amount));
            return (
              <button
                key={day}
                type="button"
                disabled={list.length === 0}
                aria-pressed={selected === day}
                aria-label={`Ngày ${i + 1}, ${list.length} khoản`}
                onClick={() => setSelected(selected === day ? null : day)}
                className={cn(
                  "min-h-16 min-w-0 rounded-lg border p-1 text-left align-top flex flex-col",
                  selected === day ? "border-primary bg-primary/5" : "border-border",
                  list.length > 0 ? "cursor-pointer hover:border-primary/50" : "opacity-60"
                )}
              >
                <span className={cn("text-xs font-semibold", day === today && "text-primary underline")}>{i + 1}</span>
                {into > 0 && <span className="truncate text-[11px] font-semibold text-emerald-700 tabular-nums">+{formatAxisMoney(into)}</span>}
                {out > 0 && <span className="truncate text-[11px] font-semibold text-rose-700 tabular-nums">−{formatAxisMoney(out)}</span>}
              </button>
            );
          })}
        </div>
      </section>

      <section className="card min-w-0 space-y-3" aria-label="Các khoản trong tháng">
        <div className="flex justify-between gap-3 text-sm">
          <span>Thu <strong className="block text-emerald-700 tabular-nums">{formatCurrency(total(1))}</strong></span>
          <span className="text-right">Chi <strong className="block text-rose-700 tabular-nums">{formatCurrency(-total(-1))}</strong></span>
        </div>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có khoản nào được lên lịch. Khai báo thu nhập định kỳ, hóa đơn hoặc gói đăng ký để thấy ở đây.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((e, i) => (
              <li key={`${e.day}-${e.name}-${i}`} className="flex items-baseline gap-2 py-2 text-sm">
                <span className="w-10 shrink-0 text-xs text-muted-foreground tabular-nums">{e.day.slice(8)}/{e.day.slice(5, 7)}</span>
                <span className="min-w-0 flex-1 truncate" title={e.name}>{e.name}</span>
                <span className={cn("shrink-0 font-semibold tabular-nums", e.amount > 0 ? "text-emerald-700" : "text-rose-700")}>
                  {e.amount > 0 ? "+" : "−"}{formatCurrency(Math.abs(e.amount))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
