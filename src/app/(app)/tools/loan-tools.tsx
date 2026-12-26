"use client";

import { useState } from "react";
import { futureValue, loanSchedule, type LoanInput } from "@/lib/finance-tools";
import { formatCurrency } from "@/lib/utils";
import { MoneyField, NumberField, Result, SelectField, ToolCard, duration } from "./parts";

export function LoanTool() {
  const [principal, setPrincipal] = useState(1_000_000_000);
  const [months, setMonths] = useState(240);
  const [promoRate, setPromoRate] = useState(7);
  const [promoMonths, setPromoMonths] = useState(24);
  const [rate, setRate] = useState(11);
  const [method, setMethod] = useState<LoanInput["method"]>("LINEAR");
  const input = { principal, months: Math.max(1, Math.round(months)), promoRate, promoMonths: Math.round(promoMonths), rate };
  const loan = loanSchedule({ ...input, method });
  const other = loanSchedule({ ...input, method: method === "LINEAR" ? "ANNUITY" : "LINEAR" });
  return (
    <ToolCard inputs={<>
      <MoneyField label="Số tiền vay" value={principal} onChange={setPrincipal} />
      <NumberField label="Thời hạn (tháng)" value={months} onChange={setMonths} min={1} max={480} step={1} />
      <NumberField label="Lãi suất ưu đãi (%/năm)" value={promoRate} onChange={setPromoRate} max={60} />
      <NumberField label="Số tháng ưu đãi" value={promoMonths} onChange={setPromoMonths} max={480} step={1} />
      <NumberField label="Lãi suất sau ưu đãi (%/năm)" value={rate} onChange={setRate} max={60} />
      <SelectField label="Cách trả" value={method} onChange={setMethod} options={[{ value: "LINEAR", label: "Gốc đều, lãi giảm dần" }, { value: "ANNUITY", label: "Trả đều mỗi tháng" }]} />
    </>}>
      <dl>
        <Result label="Tháng đầu trả" value={formatCurrency(loan.firstPayment)} strong />
        <Result label="Tháng cao nhất" value={formatCurrency(loan.highestPayment)} />
        <Result label={`Tổng lãi sau ${duration(input.months)}`} value={formatCurrency(loan.totalInterest)} tone="bad" />
        <Result label={method === "LINEAR" ? "Tổng lãi nếu trả đều" : "Tổng lãi nếu trả gốc đều"} value={formatCurrency(other.totalInterest)} />
      </dl>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">Lịch trả từng tháng</summary>
        <div className="mt-3 max-h-96 overflow-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
              <tr><th className="py-2 pr-3">Tháng</th><th className="py-2 pr-3 text-right">Gốc</th><th className="py-2 pr-3 text-right">Lãi</th><th className="py-2 pr-3 text-right">Phải trả</th><th className="py-2 text-right">Còn nợ</th></tr>
            </thead>
            <tbody>
              {loan.rows.map((r) => (
                <tr key={r.month} className="border-t border-border">
                  <td className="py-1.5 pr-3">{r.month}</td>
                  {[r.principal, r.interest, r.payment, r.balance].map((v, i) => <td key={i} className="whitespace-nowrap py-1.5 pr-3 text-right last:pr-0">{formatCurrency(v)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </ToolCard>
  );
}

export function CompareTool() {
  const [amount, setAmount] = useState(100_000_000);
  const [months, setMonths] = useState(12);
  const [debt, setDebt] = useState(12);
  const [saving, setSaving] = useState(6);
  const [invest, setInvest] = useState(8);
  const rows = [
    { label: "Trả nợ trước hạn", rate: debt, note: "Số lãi không phải trả nữa, chưa trừ phí trả trước hạn" },
    { label: "Gửi tiết kiệm", rate: saving, note: "Gần như chắc chắn" },
    { label: "Mua vàng hoặc đầu tư", rate: invest, note: "Mức bạn kỳ vọng, có thể lỗ" },
  ]
    .map((r) => ({ ...r, gain: futureValue(amount, r.rate, Math.round(months)) - amount }))
    .sort((a, b) => b.gain - a.gain);
  return (
    <ToolCard inputs={<>
      <MoneyField label="Số tiền đang có" value={amount} onChange={setAmount} />
      <NumberField label="Trong bao lâu (tháng)" value={months} onChange={setMonths} min={1} max={480} step={1} />
      <NumberField label="Lãi suất khoản nợ (%/năm)" value={debt} onChange={setDebt} max={100} />
      <NumberField label="Lãi tiết kiệm (%/năm)" value={saving} onChange={setSaving} max={50} />
      <NumberField label="Kỳ vọng từ vàng, đầu tư (%/năm)" value={invest} onChange={setInvest} max={100} />
    </>}>
      <ol className="space-y-3">
        {rows.map((r, i) => (
          <li key={r.label} className="flex flex-wrap items-center justify-between gap-x-4 rounded-xl border border-border p-4">
            <div className="min-w-0">
              <p className="font-semibold">{i + 1}. {r.label}</p>
              <p className="text-xs text-muted-foreground">{r.note}</p>
            </div>
            <p className="font-bold tabular-nums text-emerald-700">+{formatCurrency(r.gain)}</p>
          </li>
        ))}
      </ol>
    </ToolCard>
  );
}
