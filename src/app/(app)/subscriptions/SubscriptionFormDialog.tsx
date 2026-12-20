"use client";

import { useState, useTransition } from "react";
import { CalendarClock, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { cn, formatCurrency, toVNDateInputValue } from "@/lib/utils";
import { createSubscription, updateSubscription } from "@/actions/subscriptions";
import {
  SUBSCRIPTION_CYCLES,
  SUBSCRIPTION_CYCLE_LABEL,
  SUBSCRIPTION_GROUPS,
  SUBSCRIPTION_GROUP_META,
  SUBSCRIPTION_PRESETS,
  SUBSCRIPTION_STATUSES,
  SUBSCRIPTION_STATUS_META,
  toMonthlyEquivalentVnd,
  toVndAmount,
  type SubscriptionCurrency,
  type SubscriptionCycle,
  type SubscriptionGroup,
  type SubscriptionPreset,
  type SubscriptionStatus,
} from "@/lib/subscriptions";
import { ModalShell, fieldClass, labelClass } from "./ModalShell";
import type { CategoryOption, SubscriptionRow, WalletOption } from "./types";

function firstError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    for (const v of Object.values(err as Record<string, unknown>)) {
      if (Array.isArray(v) && typeof v[0] === "string") return v[0];
    }
  }
  return "Không thể lưu gói đăng ký";
}

export function SubscriptionFormDialog({
  editing,
  wallets,
  categories,
  usdToVndRate,
  onClose,
}: {
  editing: SubscriptionRow | null;
  wallets: WalletOption[];
  categories: CategoryOption[];
  usdToVndRate: number;
  onClose: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(editing?.name ?? "");
  const [provider, setProvider] = useState(editing?.provider ?? "");
  const [group, setGroup] = useState<SubscriptionGroup>(editing?.serviceGroup ?? "AI");
  const [currency, setCurrency] = useState<SubscriptionCurrency>(editing?.currency ?? "USD");
  const [amount, setAmount] = useState<number>(editing?.amount ?? 0);
  const [rateOverride, setRateOverride] = useState<string>(editing?.exchangeRate ? String(editing.exchangeRate) : "");
  const [cycle, setCycle] = useState<SubscriptionCycle>(editing?.billingCycle ?? "MONTHLY");
  const [nextDate, setNextDate] = useState<string>(
    editing ? toVNDateInputValue(editing.nextBillingDate) : toVNDateInputValue(new Date())
  );
  const [remindDays, setRemindDays] = useState<number>(editing?.remindDaysBefore ?? 3);
  const [status, setStatus] = useState<SubscriptionStatus>(editing?.status ?? "ACTIVE");
  const [autoRenew, setAutoRenew] = useState<boolean>(editing?.autoRenew ?? true);
  const [walletId, setWalletId] = useState<string>(
    editing?.walletId ?? wallets.find((w) => w.type === "CREDIT")?.id ?? ""
  );
  const [categoryId, setCategoryId] = useState<string>(
    editing?.categoryId ?? categories.find((c) => c.name === "Hóa đơn")?.id ?? ""
  );
  const [cancelUrl, setCancelUrl] = useState(editing?.cancelUrl ?? "");
  const [note, setNote] = useState(editing?.note ?? "");

  const applyPreset = (p: SubscriptionPreset) => {
    setName(p.name);
    setProvider(p.provider);
    setGroup(p.group);
    setCurrency(p.currency);
    setAmount(p.amount);
    setCycle(p.cycle);
    setCancelUrl(p.cancelUrl ?? "");
  };

  const rateNum = Number(rateOverride.replace(/[^\d.]/g, "")) || null;
  const preview = { amount, currency, exchangeRate: rateNum, billingCycle: cycle };
  const perPeriodVnd = amount > 0 ? toVndAmount(preview, usdToVndRate) : 0;
  const perMonthVnd = amount > 0 ? toMonthlyEquivalentVnd(preview, usdToVndRate) : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    if (!name.trim()) return void toast.warning("Nhập tên gói / dịch vụ");
    if (!amount || amount <= 0) return void toast.warning("Giá mỗi kỳ phải lớn hơn 0");
    if (!nextDate) return void toast.warning("Chọn ngày đến hạn tiếp theo");

    const fd = new FormData();
    fd.set("name", name.trim());
    fd.set("provider", provider.trim());
    fd.set("serviceGroup", group);
    fd.set("amount", String(amount));
    fd.set("currency", currency);
    if (currency === "USD" && rateNum) fd.set("exchangeRate", String(rateNum));
    fd.set("billingCycle", cycle);
    fd.set("nextBillingDate", nextDate);
    // Giữ ngày thu tiền theo ngày đến hạn đã chọn (VD 31 → tự lùi về cuối tháng ngắn)
    if (cycle !== "WEEKLY") fd.set("billingDay", String(Number(nextDate.slice(8, 10))));
    fd.set("remindDaysBefore", String(remindDays));
    fd.set("status", status);
    fd.set("autoRenew", autoRenew ? "true" : "false");
    fd.set("walletId", walletId);
    fd.set("categoryId", categoryId);
    fd.set("cancelUrl", cancelUrl.trim());
    fd.set("note", note.trim());

    startTransition(async () => {
      const res = editing ? await updateSubscription(editing.id, fd) : await createSubscription(fd);
      if ("success" in res && res.success) {
        toast.success(editing ? "Đã cập nhật gói đăng ký" : `Đã thêm "${name.trim()}"`);
        onClose();
      } else {
        toast.error(firstError((res as any).error));
      }
    });
  };

  return (
    <ModalShell
      title={editing ? "Chỉnh sửa gói đăng ký" : "Thêm gói đăng ký / chi phí cố định"}
      subtitle="Theo dõi thời hạn trả, quy đổi USD → VNĐ và đưa vào dự tính chi phí tháng sau"
      icon={<CalendarClock size={18} className="text-violet-600 shrink-0" />}
      onClose={onClose}
      maxWidth="max-w-2xl"
    >
      {!editing && (
        <div>
          <p className={labelClass}>
            <Sparkles size={12} className="inline mr-1 text-violet-600" />
            Chọn nhanh (giá tham khảo — sửa lại theo gói thực tế)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {SUBSCRIPTION_PRESETS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p)}
                className={cn(
                  "px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors cursor-pointer",
                  name === p.name
                    ? "border-violet-500 bg-violet-600 text-white"
                    : "border-slate-200 dark:border-slate-700 hover:border-violet-400 hover:bg-violet-50 dark:hover:bg-violet-950/40 text-slate-700 dark:text-slate-200"
                )}
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-name">Tên gói / dịch vụ *</label>
            <input id="sub-name" className={fieldClass} value={name} maxLength={120}
              onChange={(e) => setName(e.target.value)} placeholder="VD: ChatGPT Plus" />
          </div>
          <div>
            <label className={labelClass} htmlFor="sub-provider">Nhà cung cấp</label>
            <input id="sub-provider" className={fieldClass} value={provider} maxLength={120}
              onChange={(e) => setProvider(e.target.value)} placeholder="VD: OpenAI" />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-group">Nhóm</label>
            <select id="sub-group" className={fieldClass} value={group}
              onChange={(e) => setGroup(e.target.value as SubscriptionGroup)}>
              {SUBSCRIPTION_GROUPS.map((g) => (
                <option key={g} value={g}>{SUBSCRIPTION_GROUP_META[g].label}</option>
              ))}
            </select>
          </div>
          <div>
            <span className={labelClass}>Đơn vị tiền</span>
            <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Đơn vị tiền">
              {(["USD", "VND"] as const).map((c) => (
                <button key={c} type="button" role="radio" aria-checked={currency === c}
                  onClick={() => { setCurrency(c); setAmount(0); }}
                  className={cn(
                    "py-2.5 rounded-xl border text-sm font-bold transition-colors cursor-pointer",
                    currency === c
                      ? "border-violet-500 bg-violet-600 text-white"
                      : "border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  )}>
                  {c === "USD" ? "USD ($)" : "VNĐ (₫)"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-amount">Giá mỗi kỳ *</label>
            {currency === "USD" ? (
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500">$</span>
                <input id="sub-amount" type="number" inputMode="decimal" min={0.01} step={0.01} max={1000000}
                  className={cn(fieldClass, "pl-7 tabular-nums")}
                  value={amount > 0 ? amount : ""}
                  onChange={(e) => setAmount(Math.round(Number(e.target.value) * 100) / 100 || 0)}
                  placeholder="20.00" />
              </div>
            ) : (
              <SmartCurrencyInput key="vnd" id="sub-amount" value={amount > 0 ? amount : undefined}
                allowDecimals={false} showQuickButtons={false} showWordsPreview={false}
                onChangeValue={(v) => setAmount(v)} placeholder="VD: 260.000" />
            )}
          </div>
          {currency === "USD" ? (
            <div>
              <label className={labelClass} htmlFor="sub-rate">
                Tỷ giá riêng (để trống = dùng {usdToVndRate.toLocaleString("vi-VN")} ₫/$)
              </label>
              <input id="sub-rate" type="number" inputMode="numeric" min={1000} max={100000} step={1}
                className={cn(fieldClass, "tabular-nums")} value={rateOverride}
                onChange={(e) => setRateOverride(e.target.value)}
                placeholder="VD: 26300 (tỷ giá bán thẻ Visa)" />
            </div>
          ) : (
            <div />
          )}
        </div>

        {amount > 0 && (
          <div className="rounded-xl border border-violet-200 dark:border-violet-900 bg-violet-50/70 dark:bg-violet-950/30 px-3.5 py-2.5 text-xs text-violet-900 dark:text-violet-200 flex flex-wrap gap-x-4 gap-y-1">
            <span>≈ <b className="tabular-nums">{formatCurrency(perPeriodVnd)}</b> / {SUBSCRIPTION_CYCLE_LABEL[cycle]}</span>
            {cycle !== "MONTHLY" && (
              <span>Bình quân <b className="tabular-nums">{formatCurrency(perMonthVnd)}</b> / tháng</span>
            )}
            <span>Cả năm <b className="tabular-nums">{formatCurrency(perMonthVnd * 12)}</b></span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-cycle">Chu kỳ</label>
            <select id="sub-cycle" className={fieldClass} value={cycle}
              onChange={(e) => setCycle(e.target.value as SubscriptionCycle)}>
              {SUBSCRIPTION_CYCLES.map((c) => (
                <option key={c} value={c}>Mỗi {SUBSCRIPTION_CYCLE_LABEL[c]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="sub-next">Đến hạn trả tiếp theo *</label>
            <input id="sub-next" type="date" className={fieldClass} value={nextDate}
              onChange={(e) => setNextDate(e.target.value)} />
          </div>
          <div>
            <label className={labelClass} htmlFor="sub-remind">Nhắc trước (ngày)</label>
            <input id="sub-remind" type="number" min={0} max={30} className={cn(fieldClass, "tabular-nums")}
              value={remindDays} onChange={(e) => setRemindDays(Math.min(30, Math.max(0, Number(e.target.value) || 0)))} />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-status">Trạng thái</label>
            <select id="sub-status" className={fieldClass} value={status}
              onChange={(e) => setStatus(e.target.value as SubscriptionStatus)}>
              {SUBSCRIPTION_STATUSES.map((s) => (
                <option key={s} value={s}>{SUBSCRIPTION_STATUS_META[s].label}</option>
              ))}
            </select>
            {status === "TRIAL" && (
              <p className="text-xs text-sky-700 dark:text-sky-300 mt-1">
                Ngày đến hạn = ngày hết dùng thử (bắt đầu tính phí).
              </p>
            )}
          </div>
          <label className="flex items-center gap-2.5 mt-6 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
            <input type="checkbox" checked={autoRenew} onChange={(e) => setAutoRenew(e.target.checked)}
              className="w-4 h-4 accent-violet-600" />
            Tự động gia hạn
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="sub-wallet">Thanh toán bằng ví / thẻ</label>
            <select id="sub-wallet" className={fieldClass} value={walletId} onChange={(e) => setWalletId(e.target.value)}>
              <option value="">— Chưa chọn —</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>{w.name}{w.type === "CREDIT" ? " (thẻ tín dụng)" : ""}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="sub-cat">Danh mục chi khi thanh toán</label>
            <select id="sub-cat" className={fieldClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">— Tự chọn &quot;Hóa đơn&quot; —</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ""}{c.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="sub-url">Link quản lý / hủy gói</label>
          <input id="sub-url" type="url" className={fieldClass} value={cancelUrl} maxLength={500}
            onChange={(e) => setCancelUrl(e.target.value)} placeholder="https://..." />
        </div>

        <div>
          <label className={labelClass} htmlFor="sub-note">Ghi chú</label>
          <textarea id="sub-note" rows={2} className={cn(fieldClass, "resize-y")} value={note} maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="VD: dùng chung với team, email đăng ký, mã khuyến mãi hết hạn tháng 3..." />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <button type="button" onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-border hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            Hủy
          </button>
          <button type="submit" disabled={isPending}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-60 cursor-pointer">
            {isPending ? "Đang lưu..." : editing ? "Lưu thay đổi" : "Thêm gói"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
