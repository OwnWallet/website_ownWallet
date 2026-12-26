"use client";

import { useState } from "react";
import { fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { ColumnMappingSchema, type ColumnMapping, type TablePreview } from "@/lib/ai/column-mapping";

const FIELDS = [
  ["date", "Cột ngày"],
  ["description", "Cột nội dung"],
  ["amount", "Cột số tiền (một cột)"],
  ["debit", "Cột tiền ra"],
  ["credit", "Cột tiền vào"],
] as const;

/** Tự chỉ cột khi bộ đọc không nhận ra mẫu file. Cách đọc được lưu lại cho các file cùng mẫu. */
export function ColumnMapper({ table, onSubmit, onCancel }: { table: TablePreview; onSubmit: (mapping: ColumnMapping) => void; onCancel: () => void }) {
  const [mapping, setMapping] = useState(table.mapping);
  const width = Math.max(...table.rows.map((r) => r.length));
  const header = table.rows[mapping.headerRow] ?? [];
  const columnName = (i: number) => `${i + 1}. ${header[i]?.trim() || "(trống)"}`;
  const check = ColumnMappingSchema.safeParse(mapping);
  const used = new Set(FIELDS.map(([key]) => mapping[key]).filter((i) => i >= 0));

  return (
    <form
      className="card space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (check.success) onSubmit(check.data);
      }}
    >
      <div>
        <h2 className="text-base font-bold">Chỉ cột trong file</h2>
        <p className="text-sm text-muted-foreground">Lần sau tải file cùng mẫu, ứng dụng tự đọc theo cách này.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className={labelClass} htmlFor="map-header">Dòng tiêu đề</label>
          <select id="map-header" className={fieldClass} value={mapping.headerRow} onChange={(e) => setMapping({ ...mapping, headerRow: Number(e.target.value) })}>
            {table.rows.map((r, i) => <option key={i} value={i}>Dòng {i + 1}: {r.filter(Boolean).slice(0, 3).join(", ").slice(0, 40) || "(trống)"}</option>)}
          </select>
        </div>
        {FIELDS.map(([key, label]) => (
          <div key={key}>
            <label className={labelClass} htmlFor={`map-${key}`}>{label}</label>
            <select id={`map-${key}`} className={fieldClass} value={mapping[key]} onChange={(e) => setMapping({ ...mapping, [key]: Number(e.target.value) })}>
              <option value={-1}>Không có</option>
              {Array.from({ length: width }, (_, i) => <option key={i} value={i}>{columnName(i)}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="max-h-72 overflow-auto rounded-xl border border-border">
        <table className="w-full text-xs">
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i} className={i === mapping.headerRow ? "bg-muted font-bold" : i < mapping.headerRow ? "text-muted-foreground" : ""}>
                {Array.from({ length: width }, (_, c) => (
                  <td key={c} className={`max-w-56 truncate whitespace-nowrap border-b border-border px-2.5 py-1.5 ${used.has(c) ? "bg-orange-50" : ""}`}>{r[c]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!check.success && <p className="text-sm text-muted-foreground">{check.error.issues[0].message}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="btn-secondary px-4 py-2 text-sm">Hủy</button>
        <button type="submit" disabled={!check.success} className="btn-primary px-4 py-2 text-sm disabled:opacity-60">Đọc file</button>
      </div>
    </form>
  );
}
