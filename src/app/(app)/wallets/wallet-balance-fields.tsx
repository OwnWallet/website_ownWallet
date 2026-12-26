"use client";

import { useState } from "react";
import { ForeignAmount } from "@/components/ui/foreign-amount";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { CURRENCIES } from "@/lib/currency";

const field = "w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary";
const label = "text-xs font-semibold text-foreground block mb-1";

/** Đồng tiền và số dư ban đầu. Ví ngoại tệ gửi cả số gốc lẫn số quy đổi ra đồng. */
export function WalletBalanceFields({ defaults }: { defaults?: { currency?: string | null; balance: number; openingOriginal?: number | null } }) {
  const [currency, setCurrency] = useState(defaults?.currency || "VND");
  const keep = defaults && currency === (defaults.currency || "VND");
  const [foreign, setForeign] = useState({ original: defaults?.openingOriginal ?? 0, vnd: defaults?.balance ?? 0 });

  return (
    <>
      <div>
        <label htmlFor="wallet-currency" className={label}>Loại tiền</label>
        <select id="wallet-currency" name="currency" value={currency} className={field}
          onChange={(e) => {
            setCurrency(e.target.value);
            setForeign({ original: 0, vnd: 0 });
          }}>
          {CURRENCIES.map((c) => <option key={c} value={c}>{c === "VND" ? "VND (đồng)" : c}</option>)}
        </select>
      </div>
      {currency === "VND" ? (
        <div>
          <label htmlFor="wallet-balance" className={label}>Số dư ban đầu (₫)</label>
          <SmartCurrencyInput id="wallet-balance" name="balance" defaultValue={keep ? defaults.balance : 0} className={field} showQuickButtons showWordsPreview />
        </div>
      ) : (
        <>
          <ForeignAmount
            key={currency}
            currency={currency}
            label="Số dư ban đầu"
            initialOriginal={keep ? defaults.openingOriginal : undefined}
            initialVnd={keep ? defaults.balance : undefined}
            onChange={(original, vnd) => setForeign({ original, vnd })}
          />
          <input type="hidden" name="openingOriginal" value={foreign.original} />
          <input type="hidden" name="balance" value={foreign.vnd} />
        </>
      )}
    </>
  );
}
