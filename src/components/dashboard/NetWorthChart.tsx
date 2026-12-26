"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { NetWorthPoint } from "@/lib/net-worth-db";
import { subMoney } from "@/lib/money";
import { formatAxisMoney, formatCurrency } from "@/lib/utils";

const vnDay = (day: string) => day.split("-").reverse().join("/");

export function NetWorthChart({ points }: { points: NetWorthPoint[] }) {
  if (points.length === 0) return null;
  const last = points[points.length - 1];
  const change = subMoney(last.total, points[0].total);
  return (
    <section className="card space-y-3 min-w-0" aria-labelledby="nw-title">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="nw-title" className="text-base font-bold text-foreground">Tài sản ròng theo thời gian</h2>
        <p className="text-sm tabular-nums">
          <strong>{formatCurrency(last.total)}</strong>
          {points.length > 1 && (
            <span className={change >= 0 ? "text-emerald-700" : "text-rose-700"}>
              {" "}({change >= 0 ? "+" : "−"}{formatCurrency(Math.abs(change))} từ {vnDay(points[0].day)})
            </span>
          )}
        </p>
      </div>
      {points.length > 1 ? (
        <div className="h-60 w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 5, right: 5, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={32} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={(d: string) => `${d.slice(8)}/${d.slice(5, 7)}`} />
              <YAxis axisLine={false} tickLine={false} width={64} domain={["auto", "auto"]} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={formatAxisMoney} />
              <Tooltip formatter={(v, name) => [formatCurrency(Number(v)), name]} labelFormatter={(d) => vnDay(String(d))} />
              <Area name="Tài sản ròng" dataKey="total" type="linear" stroke="#0f766e" strokeWidth={2} fill="#0f766e" fillOpacity={0.12} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Số liệu được lưu mỗi ngày. Biểu đồ hiện khi có từ hai ngày trở lên.</p>
      )}
    </section>
  );
}
