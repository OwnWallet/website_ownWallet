import { fromCents, toCents } from "@/lib/money";

/** Ngoại tệ có trong bảng tỷ giá Vietcombank */
export const CURRENCIES = ["VND", "USD", "EUR", "JPY", "GBP", "AUD", "CAD", "SGD", "CHF", "HKD", "KRW", "THB", "CNY", "TWD", "MYR"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const isForeign = (currency: string | null | undefined): currency is string => Boolean(currency) && currency !== "VND";

const WHOLE = new Set(["JPY", "KRW"]);
export const formatForeign = (amount: number, currency: string) =>
  `${amount.toLocaleString("vi-VN", { maximumFractionDigits: WHOLE.has(currency) ? 0 : 2 })} ${currency}`;

/**
 * Số dư theo ngoại tệ của ví. Giao dịch chưa ghi số ngoại tệ được cộng riêng bằng đồng
 * để nơi hiển thị quy đổi theo tỷ giá hiện tại.
 */
export function originalBalance(
  wallet: { currency: string; balance: number | string; openingOriginal: number | string | null },
  txs: { amount: number | string; type: string; originalAmount: number | string | null; originalCurrency: string | null }[]
): { known: number; missingVnd: number } {
  let known = toCents(wallet.openingOriginal);
  let missing = wallet.openingOriginal == null ? toCents(wallet.balance) : 0;
  for (const t of txs) {
    const sign = t.type === "INCOME" ? 1 : -1;
    if (t.originalAmount != null && t.originalCurrency === wallet.currency) known += sign * toCents(t.originalAmount);
    else missing += sign * toCents(t.amount);
  }
  return { known: fromCents(known), missingVnd: fromCents(missing) };
}
