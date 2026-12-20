"use client";

import { useState } from "react";
import { CalendarRange, Info, Layers, Repeat, ShoppingBag, TrendingDown, TrendingUp } from "lucide-react";
import { FitAmount } from "@/components/ui/fit-amount";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import { SUBSCRIPTION_GROUP_META, sumForecastLayers, type NextMonthForecast } from "@/lib/subscriptions";

type LayerKey = "fixed" | "commitments" | "variable";

const LAYER_META: Record<LayerKey, { label: string; hint: string; icon: typeof Repeat }> = {
  fixed: { label: "Lớp 1 · Gói đăng ký & hóa đơn cố định", hint: "Chắc chắn phát sinh", icon: Repeat },
  commitments: { label: "Lớp 2 · Trả góp thẻ & nợ phải trả", hint: "Cam kết theo lịch", icon: Layers },
  variable: { label: "Lớp 3 · Chi tiêu biến đổi ước tính", hint: "Bình quân 3 tháng", icon: ShoppingBag },
};

export function ForecastPanel({ forecast }: { forecast: NextMonthForecast }) {
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({ fixed: true, commitments: true, variable: true });
  const total = sumForecastLayers(forecast, layers);
  const net = forecast.income.expected - total;
  const layerTotals: Record<LayerKey, number> = {
    fixed: forecast.layer1.total,
    commitments: forecast.layer2.total,
    variable: forecast.layer3.estimatedVariableSpending,
  };

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5 space-y-4" aria-labelledby="forecast-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="forecast-title" className="font-bold text-base text-foreground flex items-center gap-2">
            <CalendarRange size={18} className="text-violet-600 shrink-0" />
            Dự tính chi phí {forecast.month.label}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Bật / tắt từng lớp để xem kịch bản tối thiểu (chỉ khoản cố định) hoặc đầy đủ.
          </p>
        </div>
        <div className="text-right">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">Tổng dự tính</p>
          <p className="text-2xl font-extrabold text-rose-600 tabular-nums"><FitAmount>{formatCurrency(total)}</FitAmount></p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {(Object.keys(LAYER_META) as LayerKey[]).map((k) => {
          const Icon = LAYER_META[k].icon;
          return (
            <button key={k} type="button" aria-pressed={layers[k]}
              onClick={() => setLayers((p) => ({ ...p, [k]: !p[k] }))}
              className={cn(
                "text-left rounded-xl border px-3 py-2.5 transition-colors cursor-pointer",
                layers[k]
                  ? "border-violet-400 bg-violet-50 dark:bg-violet-950/30"
                  : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 opacity-70"
              )}>
              <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <Icon size={14} className="shrink-0" /> {LAYER_META[k].label}
              </span>
              <span className="flex items-baseline justify-between gap-2 mt-1">
                <span className="text-xs text-slate-600 dark:text-slate-400">{layers[k] ? LAYER_META[k].hint : "Đang tắt"}</span>
                <span className="font-bold tabular-nums text-sm text-slate-900 dark:text-slate-50">
                  <FitAmount>{formatCurrency(layerTotals[k])}</FitAmount>
                </span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Thu nhập & cân đối */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="rounded-xl border border-border px-3 py-2.5">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
            <TrendingUp size={13} className="text-emerald-600" /> Thu nhập dự kiến
          </p>
          <p className="font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            <FitAmount>{formatCurrency(forecast.income.expected)}</FitAmount>
          </p>
          <p className="text-xs text-slate-500">
            {forecast.income.source === "CASH_FLOW"
              ? "Theo nguồn thu định kỳ"
              : forecast.income.source === "HISTORY_AVG"
              ? "Bình quân thu 3 tháng (chưa khai báo nguồn thu)"
              : "Chưa có dữ liệu thu nhập"}
          </p>
        </div>
        <div className="rounded-xl border border-border px-3 py-2.5">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1">
            {net >= 0 ? <TrendingUp size={13} className="text-emerald-600" /> : <TrendingDown size={13} className="text-rose-600" />}
            Còn lại dự kiến
          </p>
          <p className={cn("font-bold tabular-nums", net >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600")}>
            <FitAmount>{formatCurrency(net)}</FitAmount>
          </p>
          <p className="text-xs text-slate-500">Thu nhập − các lớp đang bật</p>
        </div>
        <div className="rounded-xl border border-border px-3 py-2.5">
          <p className="text-xs font-semibold text-slate-600 dark:text-slate-400">Gói đăng ký / thu nhập</p>
          <p className="font-bold tabular-nums text-slate-900 dark:text-slate-50">
            {forecast.subscriptionToIncomeRatio === null ? "—" : `${forecast.subscriptionToIncomeRatio.toLocaleString("vi-VN")}%`}
          </p>
          <p className="text-xs text-slate-500">
            Ngân sách tháng này: <span className="tabular-nums">{formatCurrency(forecast.currentMonthBudgetTotal)}</span>
          </p>
        </div>
      </div>

      {/* Lớp 1 chi tiết */}
      {layers.fixed && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-400">Lớp 1 — chi tiết</h3>
          {forecast.layer1.items.length === 0 ? (
            <p className="text-xs text-slate-500">Không có gói / hóa đơn nào đến hạn trong {forecast.month.label}.</p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {forecast.layer1.items.map((it) => (
                <li key={`${it.kind}-${it.id}`} className={cn("flex items-center gap-3 px-3 py-2", it.duplicateOf && "opacity-60")}>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: SUBSCRIPTION_GROUP_META[it.group].color }} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate text-slate-900 dark:text-slate-50">
                      {it.name}
                      {it.kind === "BILL" && <span className="ml-1.5 text-xs font-medium text-slate-500">(hóa đơn định kỳ)</span>}
                      {it.isTrial && <span className="ml-1.5 text-xs font-semibold text-sky-700">· hết dùng thử</span>}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {it.dates.map((d) => formatDate(d)).join(", ")}
                      {it.occurrences > 1 && ` · ${it.occurrences} lần`}
                      {it.currency === "USD" && ` · ${it.originalAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} USD/kỳ`}
                    </p>
                    {it.duplicateOf && (
                      <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1">
                        <Info size={12} className="shrink-0" /> Trùng với gói &quot;{it.duplicateOf}&quot; — không cộng 2 lần
                      </p>
                    )}
                  </div>
                  <span className={cn("text-sm font-bold tabular-nums shrink-0", it.duplicateOf && "line-through")}>
                    {formatCurrency(it.vndAmount)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {layers.commitments && forecast.layer2.items.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-400">Lớp 2 — chi tiết</h3>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {forecast.layer2.items.map((it) => (
              <li key={`${it.kind}-${it.id}`} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold truncate text-slate-900 dark:text-slate-50">
                    {it.kind === "DEBT" ? `Trả nợ ${it.name}` : it.name}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{it.detail}</p>
                </div>
                <span className="text-sm font-bold tabular-nums shrink-0">{formatCurrency(it.vndAmount)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {layers.variable && (
        <div className="space-y-1.5">
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600 dark:text-slate-400">Lớp 3 — cách tính</h3>
          <div className="rounded-xl border border-border px-3 py-2.5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <p className="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
              {forecast.layer3.monthlyHistory.map((h) => (
                <span key={h.label}>{h.label}: <b>{formatCurrency(h.total)}</b></span>
              ))}
            </p>
            <p className="tabular-nums">
              Bình quân chi thật ({forecast.layer3.monthsWithData} tháng có dữ liệu, bỏ chuyển khoản nội bộ, trả nợ, đầu tư, tiết kiệm):{" "}
              <b>{formatCurrency(forecast.layer3.avgMonthlyTotalExpense)}</b> − phần cố định đã tính ở Lớp 1{" "}
              <b>{formatCurrency(forecast.layer3.estimatedFixedOverlap)}</b> ={" "}
              <b className="text-slate-900 dark:text-slate-50">{formatCurrency(forecast.layer3.estimatedVariableSpending)}</b>
            </p>
            {forecast.layer3.monthsWithData === 0 && (
              <p className="text-amber-700 dark:text-amber-400">Chưa có giao dịch chi 3 tháng gần nhất — lớp này đang là 0.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
