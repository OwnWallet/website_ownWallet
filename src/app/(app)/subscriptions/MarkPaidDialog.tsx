"use client";

import { useState, useTransition } from "react";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { formatCurrency, formatDate, toVNDateInputValue } from "@/lib/utils";
import { markSubscriptionPaid } from "@/actions/subscriptions";
import { getEffectiveExchangeRate, toVndAmount } from "@/lib/subscriptions";
import { ModalShell, fieldClass, labelClass } from "./ModalShell";
import type { CategoryOption, SubscriptionRow, WalletOption } from "./types";

export function MarkPaidDialog({
  sub,
  wallets,
  categories,
  usdToVndRate,
  onClose,
}: {
  sub: SubscriptionRow;
  wallets: WalletOption[];
  categories: CategoryOption[];
  usdToVndRate: number;
  onClose: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const [amount, setAmount] = useState<number>(toVndAmount(sub, usdToVndRate));
  const [walletId, setWalletId] = useState<string>(
    sub.walletId ?? wallets.find((w) => w.isDefault)?.id ?? wallets[0]?.id ?? ""
  );
  const [categoryId, setCategoryId] = useState<string>(sub.categoryId ?? "");
  const [paidDate, setPaidDate] = useState<string>(toVNDateInputValue(new Date()));
  const [note, setNote] = useState("");
  const [toActive, setToActive] = useState(sub.status === "TRIAL");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    if (!walletId) return void toast.warning("Chọn ví / thẻ đã dùng để thanh toán");
    if (!amount || amount <= 0) return void toast.warning("Số tiền phải lớn hơn 0");

    const fd = new FormData();
    fd.set("subscriptionId", sub.id);
    fd.set("actualAmountVnd", String(amount));
    fd.set("walletId", walletId);
    fd.set("categoryId", categoryId);
    fd.set("paidDate", paidDate);
    fd.set("note", note.trim());
    fd.set("convertTrialToActive", toActive ? "true" : "false");

    startTransition(async () => {
      const res = await markSubscriptionPaid(fd);
      if ("success" in res && res.success) {
        toast.success(`Đã ghi chi ${formatCurrency(res.amount)} từ ${res.walletName}`, {
          description: `Kỳ tiếp theo: ${formatDate(res.nextBillingDate)}`,
        });
        onClose();
      } else {
        const err = (res as any).error;
        toast.error(typeof err === "string" ? err : "Không thể ghi nhận thanh toán");
      }
    });
  };

  return (
    <ModalShell
      title={`Đã thanh toán: ${sub.name}`}
      subtitle={`Kỳ đến hạn ${formatDate(sub.nextBillingDate)} — tạo giao dịch chi & dời hạn sang kỳ sau`}
      icon={<CheckCircle2 size={18} className="text-emerald-600 shrink-0" />}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="paid-amount">Số tiền thực trừ (VNĐ)</label>
          <SmartCurrencyInput id="paid-amount" value={amount > 0 ? amount : undefined} allowDecimals={false}
            showQuickButtons={false} showWordsPreview onChangeValue={(v) => setAmount(v)} />
          {sub.currency === "USD" && (
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
              {sub.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} USD × {" "}
              {getEffectiveExchangeRate(sub, usdToVndRate).toLocaleString("vi-VN")} ₫ — sửa theo số tiền ngân hàng thực trừ
              (gồm phí chuyển đổi ngoại tệ nếu có).
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="paid-wallet">Ví / thẻ thanh toán *</label>
            <select id="paid-wallet" className={fieldClass} value={walletId} onChange={(e) => setWalletId(e.target.value)}>
              <option value="">— Chọn —</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="paid-date">Ngày thanh toán</label>
            <input id="paid-date" type="date" className={fieldClass} value={paidDate} onChange={(e) => setPaidDate(e.target.value)} />
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="paid-cat">Danh mục</label>
          <select id="paid-cat" className={fieldClass} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">— Tự chọn &quot;Hóa đơn&quot; —</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ""}{c.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor="paid-note">Ghi chú giao dịch</label>
          <input id="paid-note" className={fieldClass} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)}
            placeholder={`Thanh toán gói ${sub.name}`} />
          <p className="text-xs text-slate-500 mt-1">Giao dịch được gắn tag <b>#Gói đăng ký</b>.</p>
        </div>

        {sub.status === "TRIAL" && (
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
            <input type="checkbox" checked={toActive} onChange={(e) => setToActive(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
            Hết dùng thử — chuyển sang &quot;Đang dùng&quot;
          </label>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-border">
          <button type="button" onClick={onClose}
            className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-border hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            Hủy
          </button>
          <button type="submit" disabled={isPending}
            className="px-4 py-2.5 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60 cursor-pointer">
            {isPending ? "Đang ghi..." : "Ghi nhận thanh toán"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
