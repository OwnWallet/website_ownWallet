"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveAllocationTargets } from "@/actions/investments";
import { ModalShell, fieldClass } from "@/app/(app)/subscriptions/ModalShell";
import { ASSET_TYPES, assetTypeLabel } from "@/lib/asset-types";
import type { AllocationRow } from "@/lib/investment-math";
import { cn, formatCurrency, formatMetric } from "@/lib/utils";

export function AllocationPanel({ rows }: { rows: AllocationRow[] }) {
  const [editing, setEditing] = useState(false);
  const hasTargets = rows.some((r) => r.target !== null);

  return (
    <section className="card space-y-4 min-w-0" aria-labelledby="alloc-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="alloc-title" className="text-base font-bold text-foreground">Phân bổ tài sản</h2>
        <button type="button" onClick={() => setEditing(true)} className="text-sm font-semibold text-primary hover:underline cursor-pointer">
          {hasTargets ? "Sửa tỷ lệ mong muốn" : "Đặt tỷ lệ mong muốn"}
        </button>
      </div>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.assetType} className="space-y-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="font-semibold">{assetTypeLabel(r.assetType)}</span>
              <span className="tabular-nums">
                {formatCurrency(r.value)} · {formatMetric(r.percent)}%{r.target !== null && ` / ${formatMetric(r.target)}%`}
              </span>
            </div>
            <div className="relative h-2 rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.min(100, r.percent)}%` }} />
              {r.target !== null && <div className="absolute -top-0.5 h-3 w-0.5 bg-slate-900" style={{ left: `${Math.min(100, r.target)}%` }} />}
            </div>
            {r.rebalance !== null && r.rebalance !== 0 && (
              <p className={cn("text-xs tabular-nums", r.rebalance > 0 ? "text-emerald-700" : "text-rose-700")}>
                {r.rebalance > 0 ? "Mua thêm" : "Bán bớt"} {formatCurrency(Math.abs(r.rebalance))} để về đúng tỷ lệ
              </p>
            )}
          </li>
        ))}
      </ul>
      {editing && <TargetsDialog rows={rows} onClose={() => setEditing(false)} />}
    </section>
  );
}

function TargetsDialog({ rows, onClose }: { rows: AllocationRow[]; onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(ASSET_TYPES.map((t) => [t.value, String(rows.find((r) => r.assetType === t.value)?.target || "")]))
  );
  const total = Object.values(values).reduce((sum, v) => sum + (Number(v) || 0), 0);

  const save = () =>
    startTransition(async () => {
      const res = await saveAllocationTargets(Object.entries(values).map(([assetType, v]) => ({ assetType, percent: Number(v) || 0 })));
      if (res.error) toast.error(res.error);
      else {
        toast.success("Đã lưu tỷ lệ mong muốn");
        onClose();
      }
    });

  return (
    <ModalShell title="Tỷ lệ phân bổ mong muốn" subtitle="Để trống tất cả nếu không muốn đặt tỷ lệ" onClose={onClose}>
      <div className="space-y-2">
        {ASSET_TYPES.map((t) => (
          <div key={t.value} className="flex items-center gap-3">
            <label className="min-w-0 flex-1 text-sm" htmlFor={`tg-${t.value}`}>{t.label}</label>
            <input id={`tg-${t.value}`} type="number" min={0} max={100} step="any" value={values[t.value]} onChange={(e) => setValues({ ...values, [t.value]: e.target.value })}
              className={cn(fieldClass, "w-24 text-right tabular-nums")} />
            <span className="text-sm">%</span>
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
        <span className={cn("text-sm font-semibold tabular-nums", total !== 0 && Math.abs(total - 100) >= 0.01 && "text-rose-700")}>Tổng {formatMetric(total)}%</span>
        <button type="button" onClick={save} disabled={pending} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-primary text-primary-foreground disabled:opacity-60 cursor-pointer">
          {pending ? "Đang lưu..." : "Lưu"}
        </button>
      </div>
    </ModalShell>
  );
}
