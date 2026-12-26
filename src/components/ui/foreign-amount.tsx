"use client";

import { useEffect, useId, useRef, useState } from "react";
import { getFxRate } from "@/actions/fx";
import { formatCurrency } from "@/lib/utils";

const field =
  "w-full rounded-xl border border-slate-200 bg-background px-3 py-2.5 text-sm font-medium tabular-nums focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";

/** Nhập số tiền ngoại tệ và tỷ giá, trả về số tiền gốc kèm số đồng quy đổi */
export function ForeignAmount({
  currency,
  label,
  initialOriginal,
  initialVnd,
  onChange,
}: {
  currency: string;
  label: string;
  initialOriginal?: number | null;
  initialVnd?: number;
  onChange: (original: number, vnd: number) => void;
}) {
  const id = useId();
  const known = initialOriginal && initialVnd ? Math.abs(initialVnd / initialOriginal) : null;
  const [original, setOriginal] = useState(initialOriginal != null ? String(initialOriginal) : "");
  const [rate, setRate] = useState(known ? String(Math.round(known * 100) / 100) : "");
  const touched = useRef(Boolean(known));

  const report = (o: string, r: string) => onChange(Number(o) || 0, Math.round((Number(o) || 0) * (Number(r) || 0)));

  useEffect(() => {
    if (touched.current) return;
    let active = true;
    getFxRate(currency)
      .then((r) => {
        if (active && r && !touched.current) setRate(String(r));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [currency]);

  // Tỷ giá về sau khi đã gõ số tiền
  const latest = useRef({ original, report });
  useEffect(() => {
    latest.current = { original, report };
  });
  useEffect(() => {
    if (!touched.current && rate && latest.current.original) latest.current.report(latest.current.original, rate);
  }, [rate]);

  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label htmlFor={`${id}-o`} className="mb-1.5 block text-xs font-semibold">{label} ({currency})</label>
        <input id={`${id}-o`} type="number" inputMode="decimal" step="any" min={0} value={original} placeholder="0" className={field}
          onChange={(e) => {
            setOriginal(e.target.value);
            report(e.target.value, rate);
          }} />
      </div>
      <div>
        <label htmlFor={`${id}-r`} className="mb-1.5 block text-xs font-semibold">1 {currency} (₫)</label>
        <input id={`${id}-r`} type="number" inputMode="decimal" step="any" min={0} value={rate} className={field}
          onChange={(e) => {
            touched.current = true;
            setRate(e.target.value);
            report(original, e.target.value);
          }} />
      </div>
      {Number(original) > 0 && Number(rate) > 0 && (
        <p className="col-span-2 text-xs text-muted-foreground">Bằng {formatCurrency(Math.round(Number(original) * Number(rate)))}</p>
      )}
    </div>
  );
}
