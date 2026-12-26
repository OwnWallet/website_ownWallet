"use client";

import { useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatAxisMoney, formatCurrency } from "@/lib/utils";
import { simulate, type Scenario, type WhatIfInput } from "@/lib/what-if";
import { MoneyField, NumberField, Result, SelectField, ToolCard, duration } from "./parts";

const EMPTY: Scenario = { incomeChange: 0, spendingChange: 0, price: 0, downPayment: 0, months: 12, annualRate: 0, invest: 0, investRate: 7 };

export function WhatIfTool({ data }: { data: WhatIfInput }) {
  const [s, setS] = useState<Scenario>(EMPTY);
  const [horizon, setHorizon] = useState<"12" | "24" | "60">("12");
  const set = (key: keyof Scenario) => (value: number) => setS((old) => ({ ...old, [key]: value }));
  const r = simulate(data, { ...s, months: Math.round(s.months) }, Number(horizon));
  const end = r.rows[r.rows.length - 1];
  return (
    <ToolCard inputs={<>
      <h2 className="font-bold">Điều gì thay đổi?</h2>
      <NumberField label="Thu nhập tăng, giảm (%)" value={0} onChange={set("incomeChange")} min={-100} max={500} />
      <NumberField label="Chi sinh hoạt tăng, giảm (%)" value={0} onChange={set("spendingChange")} min={-100} max={500} />
      <MoneyField label="Mua một món giá" value={s.price} onChange={set("price")} />
      {s.price > 0 && <>
        <MoneyField label="Trả trước" value={s.downPayment} onChange={set("downPayment")} />
        <NumberField label="Trả góp trong (tháng, 0 là trả thẳng)" value={s.months} onChange={set("months")} max={360} step={1} />
        <NumberField label="Lãi trả góp (%/năm)" value={s.annualRate} onChange={set("annualRate")} max={100} />
      </>}
      <MoneyField label="Đầu tư đều mỗi tháng" value={s.invest} onChange={set("invest")} />
      {s.invest > 0 && <NumberField label="Lợi suất đầu tư (%/năm)" value={s.investRate} onChange={set("investRate")} max={50} />}
      <SelectField label="Nhìn trước" value={horizon} onChange={setHorizon} options={[{ value: "12", label: "1 năm" }, { value: "24", label: "2 năm" }, { value: "60", label: "5 năm" }]} />
    </>}>
      {r.brokeMonth !== null ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
          Với kế hoạch này, bạn hết tiền {r.brokeMonth === 0 ? "ngay lúc bắt đầu" : `sau ${duration(r.brokeMonth)}`}, thiếu nhiều nhất {formatCurrency(-r.lowest)}.
        </p>
      ) : (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
          Với kế hoạch này, số dư không lúc nào xuống dưới 0. Thấp nhất là {formatCurrency(r.lowest)}.
        </p>
      )}
      <div className="h-72 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={r.rows} margin={{ top: 5, right: 5, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
            <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={(m) => `T+${m}`} minTickGap={20} />
            <YAxis axisLine={false} tickLine={false} width={64} tick={{ fill: "#334155", fontSize: 12 }} tickFormatter={formatAxisMoney} />
            <Tooltip formatter={(v, n) => [formatCurrency(Number(v)), n]} labelFormatter={(m) => `Sau ${m} tháng`} />
            <Legend />
            <ReferenceLine y={0} stroke="#be123c" />
            <Line name="Giữ nguyên" dataKey="base" stroke="#64748b" strokeWidth={2} strokeDasharray="5 4" dot={false} />
            <Line name="Theo kế hoạch" dataKey="cash" stroke="#0f766e" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <dl>
        <Result label={`Tiền mặt sau ${duration(Number(horizon))}`} value={formatCurrency(end.cash)} strong />
        <Result label="Nếu giữ nguyên" value={formatCurrency(end.base)} />
        {s.invest > 0 && <Result label="Giá trị khoản đầu tư" value={formatCurrency(end.invested)} tone="good" />}
        {r.monthlyPayment > 0 && <Result label="Trả góp mỗi tháng" value={formatCurrency(r.monthlyPayment)} />}
        {r.totalInterest > 0 && <Result label="Tổng lãi trả góp" value={formatCurrency(r.totalInterest)} tone="bad" />}
        {r.loanLeft > 0 && <Result label="Còn nợ trả góp" value={formatCurrency(r.loanLeft)} tone="bad" />}
      </dl>
      <p className="text-sm text-muted-foreground">
        Dựa trên số dư hiện có, thu nhập đã lên lịch khoảng {formatCurrency(data.monthlyIncome)} và chi sinh hoạt khoảng {formatCurrency(data.monthlySpending)} mỗi tháng.
        {data.monthlyIncome === 0 && " Bạn chưa có nguồn thu định kỳ nào nên số dư chỉ giảm. Thêm lương ở trang Dòng tiền để kết quả sát hơn."}
      </p>
    </ToolCard>
  );
}
