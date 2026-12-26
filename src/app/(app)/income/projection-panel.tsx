"use client";

import { useState } from "react";
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { CashForecast } from "@/lib/cash-forecast-db";
import { cn, formatCurrency, formatAxisMoney } from "@/lib/utils";

const RANGES = [30, 90, 365] as const;
const vnDay = (day: string) => day.split("-").reverse().join("/");

export function ProjectionPanel({ forecast }: { forecast: CashForecast }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(90);
  const points = forecast.projection.points.slice(0, range + 1);
  const lowest = points.reduce((min, p) => (p.balance < min.balance ? p : min), points[0]);
  const crunch = points.find((p) => p.balance < 0);

  return (
    <section className="card space-y-4 min-w-0" aria-labelledby="projection-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="projection-title" className="text-base font-bold text-foreground">Dự báo số dư</h2>
          <p className="text-xs text-muted-foreground">
            Từ {formatCurrency(forecast.startBalance)} hiện có, cộng trừ các khoản đã lên lịch và khoảng {formatCurrency(forecast.dailySpending)} chi sinh hoạt mỗi ngày.
          </p>
        </div>
        <div className="flex gap-1 rounded-lg border border-border p-1" role="group" aria-label="Khoảng dự báo">
          {RANGES.map((r) => (
            <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)}
              className={cn("rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer", r === range ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
              {r} ngày
            </button>
          ))}
        </div>
      </div>
      {crunch && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
          Dự kiến hết tiền vào ngày <strong>{vnDay(crunch.day)}</strong>, thiếu nhiều nhất {formatCurrency(-lowest.balance)} vào {vnDay(lowest.day)}.
        </p>
      )}
      <div className="h-64 w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 5, right: 5, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
            <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={32} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={(d: string) => `${d.slice(8)}/${d.slice(5, 7)}`} />
            <YAxis axisLine={false} tickLine={false} width={64} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={(v: number) => formatAxisMoney(v)} />
            <Tooltip formatter={(v) => [formatCurrency(Number(v)), "Số dư"]} labelFormatter={(d) => vnDay(String(d))} />
            <ReferenceLine y={0} stroke="#be123c" />
            <Area dataKey="balance" type="stepAfter" stroke="#0f766e" strokeWidth={2} fill="#0f766e" fillOpacity={0.12} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Sau {range} ngày</dt>
          <dd className="font-bold tabular-nums">{formatCurrency(points[points.length - 1].balance)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Thấp nhất, ngày {vnDay(lowest.day)}</dt>
          <dd className={cn("font-bold tabular-nums", lowest.balance < 0 && "text-rose-700")}>{formatCurrency(lowest.balance)}</dd>
        </div>
      </dl>
    </section>
  );
}
