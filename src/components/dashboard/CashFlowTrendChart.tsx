"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import { formatCurrency } from "@/lib/utils";

interface MonthData {
  month: string;
  income: number;
  expense: number;
}

interface CashFlowTrendChartProps {
  data: MonthData[];
}

function CustomTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-card border border-border rounded-xl shadow-lg px-3.5 py-2.5 text-xs sm:text-sm space-y-1.5 min-w-[170px]">
      <p className="font-bold text-foreground mb-1">{label}</p>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-3 tabular-nums">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
            <span className="text-muted-foreground">{p.name}</span>
          </div>
          <span className="font-semibold text-foreground">{formatCurrency(Number(p.value))}</span>
        </div>
      ))}
      {payload.length === 2 && (
        <div className="flex items-center justify-between gap-3 border-t border-border pt-1.5 mt-0.5 tabular-nums">
          <span className="text-muted-foreground">Số dư ròng</span>
          <span className={`font-bold ${payload[0].value - payload[1].value >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
            {formatCurrency(Number(payload[0].value) - Number(payload[1].value))}
          </span>
        </div>
      )}
    </div>
  );
}

/** Trục Y gọn: < 1tr hiện "...k", >= 1tr hiện "...tr" */
function formatAxisTick(v: number): string {
  const abs = Math.abs(v);
  if (abs === 0) return "0";
  if (abs < 1_000_000) return `${Math.round(v / 1_000)}k`;
  return `${(v / 1_000_000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}tr`;
}

export function CashFlowTrendChart({ data }: CashFlowTrendChartProps) {
  if (!data || data.length === 0) {
    return (
      <div className="h-[200px] flex items-center justify-center text-muted-foreground text-sm border border-dashed border-border rounded-xl">
        Chưa có đủ dữ liệu lịch sử
      </div>
    );
  }

  return (
    <div className="h-[220px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 5, right: 5, left: 0, bottom: 4 }} barGap={3} barCategoryGap="30%">
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis
            dataKey="month"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#334155", fontSize: 12, fontWeight: 500 }}
            dy={6}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: "#334155", fontSize: 12, fontWeight: 500 }}
            tickFormatter={formatAxisTick}
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="income" name="Thu nhập" fill="#059669" radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="expense" name="Chi tiêu" fill="#e11d48" radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
