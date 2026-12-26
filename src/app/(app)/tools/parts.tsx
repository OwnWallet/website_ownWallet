"use client";

import { useId, type ReactNode } from "react";
import { fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { cn } from "@/lib/utils";

export function ToolCard({ inputs, children }: { inputs: ReactNode; children: ReactNode }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[20rem_1fr] items-start">
      <div className="card space-y-4 min-w-0">{inputs}</div>
      <div className="card space-y-5 min-w-0" aria-live="polite">{children}</div>
    </div>
  );
}

export function MoneyField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div>
      <label className={labelClass} htmlFor={id}>{label} (₫)</label>
      <SmartCurrencyInput id={id} value={value || undefined} onChangeValue={onChange} placeholder="0" />
    </div>
  );
}

export function NumberField({ label, value, onChange, min = 0, max, step = "any" }: { label: string; value: number; onChange: (v: number) => void; min?: number; max: number; step?: number | "any" }) {
  const id = useId();
  return (
    <div>
      <label className={labelClass} htmlFor={id}>{label}</label>
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} defaultValue={value} className={fieldClass}
        onChange={(e) => onChange(Math.min(max, Math.max(min, Number(e.target.value) || 0)))} />
    </div>
  );
}

export function SelectField<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  const id = useId();
  return (
    <div>
      <label className={labelClass} htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)} className={fieldClass}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

export function Result({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: "good" | "bad" }) {
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-4 border-b border-border py-2 last:border-0", strong && "text-lg")}>
      <dt className={strong ? "font-semibold" : "text-sm text-muted-foreground"}>{label}</dt>
      <dd className={cn("font-bold tabular-nums", tone === "good" && "text-emerald-700", tone === "bad" && "text-rose-700")}>{value}</dd>
    </div>
  );
}

export const duration = (months: number) => {
  const years = Math.floor(months / 12);
  return [years > 0 && `${years} năm`, (months % 12 > 0 || years === 0) && `${months % 12} tháng`].filter(Boolean).join(" ");
};
