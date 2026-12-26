"use client";

import { useState } from "react";
import { Area, AreaChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { compoundGrowth, financialFreedom } from "@/lib/finance-tools";
import { formatAxisMoney, formatCurrency } from "@/lib/utils";
import { MoneyField, NumberField, Result, ToolCard, duration } from "./parts";

export function CompoundTool() {
  const [initial, setInitial] = useState(50_000_000);
  const [monthly, setMonthly] = useState(3_000_000);
  const [rate, setRate] = useState(7);
  const [years, setYears] = useState(10);
  const points = compoundGrowth({ initial, monthly, annualRate: rate, years: Math.round(years) });
  const end = points[points.length - 1];
  return (
    <ToolCard inputs={<>
      <MoneyField label="Số tiền ban đầu" value={initial} onChange={setInitial} />
      <MoneyField label="Góp thêm mỗi tháng" value={monthly} onChange={setMonthly} />
      <NumberField label="Lãi suất (%/năm)" value={rate} onChange={setRate} max={50} />
      <NumberField label="Số năm" value={years} onChange={setYears} min={1} max={60} step={1} />
    </>}>
      <dl>
        <Result label={`Sau ${Math.round(years)} năm`} value={formatCurrency(end.value)} strong />
        <Result label="Tiền bạn góp" value={formatCurrency(end.contributed)} />
        <Result label="Tiền lãi" value={formatCurrency(end.value - end.contributed)} tone="good" />
      </dl>
      <div className="h-64 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 5, right: 5, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
            <XAxis dataKey="year" axisLine={false} tickLine={false} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={(y) => `Năm ${y}`} minTickGap={24} />
            <YAxis axisLine={false} tickLine={false} width={64} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={formatAxisMoney} />
            <Tooltip formatter={(v, n) => [formatCurrency(Number(v)), n]} labelFormatter={(y) => `Năm ${y}`} />
            <Legend />
            <Area name="Tổng" dataKey="value" stroke="#0f766e" strokeWidth={2} fill="#0f766e" fillOpacity={0.12} />
            <Area name="Tiền góp" dataKey="contributed" stroke="#b45309" strokeWidth={2} fill="#b45309" fillOpacity={0.12} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ToolCard>
  );
}

export function FreedomTool({ spending: average }: { spending: number }) {
  const [spending, setSpending] = useState(average || 15_000_000);
  const [initial, setInitial] = useState(0);
  const [monthly, setMonthly] = useState(5_000_000);
  const [rate, setRate] = useState(7);
  const [withdraw, setWithdraw] = useState(4);
  const { target, months } = financialFreedom({ spending, initial, monthly, annualRate: rate, withdrawRate: Math.max(0.5, withdraw) });
  return (
    <ToolCard inputs={<>
      <MoneyField label="Chi tiêu mỗi tháng" value={spending} onChange={setSpending} />
      {average > 0 && <p className="text-xs text-muted-foreground">Trung bình 3 tháng gần đây của bạn là {formatCurrency(average)}.</p>}
      <MoneyField label="Đã có" value={initial} onChange={setInitial} />
      <MoneyField label="Để dành mỗi tháng" value={monthly} onChange={setMonthly} />
      <NumberField label="Lợi suất sau lạm phát (%/năm)" value={rate} onChange={setRate} max={30} />
      <NumberField label="Mỗi năm rút (%)" value={withdraw} onChange={setWithdraw} min={0.5} max={20} />
    </>}>
      <dl>
        <Result label="Số tiền cần có" value={formatCurrency(target)} strong />
        <Result label="Đạt được sau" value={months === null ? "Hơn 100 năm" : months === 0 ? "Đã đủ" : duration(months)} tone={months === null ? "bad" : "good"} />
      </dl>
      <p className="text-sm text-muted-foreground">
        Với số tiền này, mỗi năm rút {withdraw}% là đủ chi tiêu. Mức 4% dựa trên thị trường Mỹ, ở Việt Nam nên để thấp hơn cho an toàn.
      </p>
    </ToolCard>
  );
}
