"use client";

import { useState } from "react";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { planPayoff, type PlanDebt, type PlanStrategy } from "@/lib/debt-plan";
import { subMoney, sumMoney } from "@/lib/money";
import { cn, formatCurrency, formatMetric } from "@/lib/utils";

const STRATEGIES: { key: PlanStrategy; label: string; hint: string }[] = [
  { key: "AVALANCHE", label: "Lãi cao trước", hint: "Tốn ít tiền lãi nhất" },
  { key: "SNOWBALL", label: "Khoản nhỏ trước", hint: "Sớm xong từng khoản" },
];
const duration = (months: number) => {
  const years = Math.floor(months / 12);
  return [years > 0 && `${years} năm`, (months % 12 > 0 || years === 0) && `${months % 12} tháng`].filter(Boolean).join(" ");
};

export function PlanPanel({ debts, year, month }: { debts: PlanDebt[]; year: number; month: number }) {
  const total = sumMoney(debts.map((d) => d.balance));
  const minimum = sumMoney(debts.map((d) => d.minimum));
  const [budget, setBudget] = useState(() => Math.max(Math.ceil(minimum / 1000) * 1000, Math.ceil(total / 12 / 100_000) * 100_000));
  const [strategy, setStrategy] = useState<PlanStrategy>("AVALANCHE");

  if (debts.length === 0) {
    return <div className="empty-state py-12"><p className="empty-state-title">Bạn không có khoản nợ nào cần trả</p></div>;
  }
  const plans = { AVALANCHE: planPayoff(debts, budget, "AVALANCHE"), SNOWBALL: planPayoff(debts, budget, "SNOWBALL") };
  const plan = plans[strategy];
  const monthName = (n: number) => {
    const at = new Date(Date.UTC(year, month - 1 + n, 1));
    return `${at.getUTCMonth() + 1}/${at.getUTCFullYear()}`;
  };

  return (
    <section className="card space-y-5 min-w-0" aria-labelledby="plan-title">
      <div>
        <h2 id="plan-title" className="text-lg font-bold">Kế hoạch trả hết nợ</h2>
        <p className="text-sm text-muted-foreground">Còn phải trả {formatCurrency(total)} trong {debts.length} khoản, chưa gồm dư nợ thẻ tín dụng.</p>
      </div>
      <div className="max-w-sm">
        <label htmlFor="plan-budget" className="block text-sm font-semibold mb-1.5">Mỗi tháng trả được (₫)</label>
        <SmartCurrencyInput id="plan-budget" value={budget || undefined} onChangeValue={setBudget} showQuickButtons={false} />
        {minimum > 0 && <p className="mt-1 text-xs text-muted-foreground">Các khoản trả góp cần ít nhất {formatCurrency(minimum)} mỗi tháng.</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Cách trả nợ">
        {STRATEGIES.map((s) => {
          const p = plans[s.key];
          return (
            <button key={s.key} type="button" aria-pressed={strategy === s.key} onClick={() => setStrategy(s.key)}
              className={cn("rounded-xl border p-4 text-left cursor-pointer", strategy === s.key ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-muted")}>
              <span className="block font-bold">{s.label}</span>
              <span className="block text-xs text-muted-foreground">{s.hint}</span>
              {p && (
                <span className="mt-2 block text-sm">
                  Hết nợ sau <strong>{duration(p.months)}</strong>, tiền lãi <strong className="tabular-nums">{formatCurrency(p.totalInterest)}</strong>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {plan ? (
        <>
          {plans.AVALANCHE && plans.SNOWBALL && plans.SNOWBALL.totalInterest > plans.AVALANCHE.totalInterest && (
            <p className="text-sm">
              Trả khoản lãi cao trước giúp bớt {formatCurrency(subMoney(plans.SNOWBALL.totalInterest, plans.AVALANCHE.totalInterest))} tiền lãi.
            </p>
          )}
          <ol className="divide-y divide-border">
            {plan.payoffs.map((p, i) => {
              const d = debts.find((x) => x.id === p.id)!;
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                  <span className="w-6 text-sm font-bold text-muted-foreground tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1 basis-40">
                    <span className="block truncate font-semibold">{p.person}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatCurrency(d.balance)}, {d.annualRate > 0 ? `lãi ${formatMetric(d.annualRate)}%/năm` : "không lãi"}
                    </span>
                  </span>
                  <span className="text-sm">Trả xong tháng <strong>{monthName(p.month)}</strong></span>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
          Số tiền này chưa đủ trả lãi và phần góp hằng tháng nên nợ không giảm. Hãy tăng số tiền mỗi tháng.
        </p>
      )}
    </section>
  );
}
