"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addInvestIncome, updateInvestment } from "@/actions/investments";
import { ModalShell, fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { ASSET_TYPES, PRICE_SOURCES, PRICE_SOURCE_LABEL } from "@/lib/asset-types";
import { toVNDateInputValue } from "@/lib/utils";

export function PriceSourceSelect({ id, defaultValue, className }: { id: string; defaultValue?: string | null; className: string }) {
  return (
    <select id={id} name="priceSource" defaultValue={defaultValue ?? ""} className={className}>
      <option value="">Tự nhập giá</option>
      {PRICE_SOURCES.map((s) => <option key={s} value={s}>{PRICE_SOURCE_LABEL[s]}</option>)}
    </select>
  );
}

function useSave(onClose: () => void) {
  const [pending, startTransition] = useTransition();
  const save = (work: () => Promise<{ error?: string }>, done: string) =>
    startTransition(async () => {
      const res = await work();
      if (res.error) toast.error(res.error);
      else {
        toast.success(done);
        onClose();
      }
    });
  return { pending, save };
}

function Actions({ pending, onClose }: { pending: boolean; onClose: () => void }) {
  return (
    <div className="flex justify-end gap-2 border-t border-border pt-3">
      <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-sm font-semibold border border-border hover:bg-muted cursor-pointer">Hủy</button>
      <button type="submit" disabled={pending} className="px-4 py-2.5 rounded-xl text-sm font-semibold bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-60 cursor-pointer">
        {pending ? "Đang lưu..." : "Lưu"}
      </button>
    </div>
  );
}

export function EditInvestmentDialog({ inv, onClose }: { inv: any; onClose: () => void }) {
  const { pending, save } = useSave(onClose);
  const firstBuy = inv.logs?.length === 1 && inv.logs[0].action === "BUY" && !inv.incomes?.length ? inv.logs[0] : null;

  return (
    <ModalShell title={`Sửa ${inv.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          save(() => updateInvestment(inv.id, fd), "Đã lưu khoản đầu tư");
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="ei-name">Tên tài sản</label>
            <input id="ei-name" name="name" required maxLength={100} defaultValue={inv.name} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="ei-type">Loại tài sản</label>
            <select id="ei-type" name="assetType" defaultValue={inv.assetType ?? "OTHER"} className={fieldClass}>
              {ASSET_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="ei-ticker">Mã</label>
            <input id="ei-ticker" name="ticker" maxLength={20} defaultValue={inv.ticker ?? ""} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="ei-source">Nguồn giá</label>
            <PriceSourceSelect id="ei-source" defaultValue={inv.priceSource} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="ei-exchange">Sàn / Nơi mua</label>
            <input id="ei-exchange" name="exchange" maxLength={100} defaultValue={inv.exchange ?? ""} className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="ei-target">Giá mục tiêu (₫)</label>
            <SmartCurrencyInput id="ei-target" name="targetPrice" defaultValue={inv.targetPrice ? Number(inv.targetPrice) : undefined} />
          </div>
        </div>
        {firstBuy ? (
          <fieldset className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-slate-700">Lệnh mua</legend>
            <div>
              <label className={labelClass} htmlFor="ei-qty">Số lượng</label>
              <input id="ei-qty" name="quantity" type="number" step="any" min="0.00000001" required defaultValue={Number(firstBuy.quantity)} className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="ei-price">Giá mua (₫)</label>
              <SmartCurrencyInput id="ei-price" name="buyPrice" required defaultValue={Number(firstBuy.price)} />
            </div>
            <div>
              <label className={labelClass} htmlFor="ei-date">Ngày mua</label>
              <input id="ei-date" name="boughtAt" type="date" required defaultValue={toVNDateInputValue(firstBuy.recordedAt)} className={fieldClass} />
            </div>
          </fieldset>
        ) : (
          <p className="text-xs text-muted-foreground">Đã có thêm lệnh mua bán hoặc cổ tức nên số lượng và giá vốn không sửa trực tiếp được.</p>
        )}
        <div>
          <label className={labelClass} htmlFor="ei-note">Ghi chú</label>
          <input id="ei-note" name="note" maxLength={500} defaultValue={inv.note ?? ""} className={fieldClass} />
        </div>
        <Actions pending={pending} onClose={onClose} />
      </form>
    </ModalShell>
  );
}

export function InvestIncomeDialog({ inv, wallets, onClose }: { inv: any; wallets: { id: string; name: string }[]; onClose: () => void }) {
  const { pending, save } = useSave(onClose);
  const [kind, setKind] = useState<"CASH" | "STOCK">("CASH");
  return (
    <ModalShell title={`Ghi cổ tức ${inv.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          save(() => addInvestIncome(inv.id, fd), "Đã ghi cổ tức");
        }}
      >
        <div>
          <label className={labelClass} htmlFor="ii-kind">Hình thức</label>
          <select id="ii-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={fieldClass}>
            <option value="CASH">Tiền mặt, lãi</option>
            <option value="STOCK">Cổ phiếu thưởng, cổ tức bằng cổ phiếu</option>
          </select>
        </div>
        {kind === "CASH" ? (
          <>
            <div>
              <label className={labelClass} htmlFor="ii-amount">Số tiền thực nhận sau thuế (₫)</label>
              <SmartCurrencyInput id="ii-amount" name="amount" required />
            </div>
            <div>
              <label className={labelClass} htmlFor="ii-wallet">Ví nhận</label>
              <select id="ii-wallet" name="walletId" defaultValue="" className={fieldClass}>
                <option value="">Không cộng vào ví</option>
                {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          </>
        ) : (
          <div>
            <label className={labelClass} htmlFor="ii-qty">Số lượng nhận thêm</label>
            <input id="ii-qty" name="quantity" type="number" step="any" min="0.00000001" required className={fieldClass} />
          </div>
        )}
        <div>
          <label className={labelClass} htmlFor="ii-date">Ngày nhận</label>
          <input id="ii-date" name="recordedAt" type="date" required max={toVNDateInputValue()} defaultValue={toVNDateInputValue()} className={fieldClass} />
        </div>
        <Actions pending={pending} onClose={onClose} />
      </form>
    </ModalShell>
  );
}
