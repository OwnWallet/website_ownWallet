import { fromCents, toCents } from "@/lib/money";

/** Số dư ví ngay sau mỗi giao dịch, tính lùi từ số dư cuối kỳ. txs phải xếp mới nhất trước và thuộc cùng một ví. */
export function runningBalances(txs: { id: string; type: string; amount: unknown }[], closing: number): Map<string, number> {
  const out = new Map<string, number>();
  let cents = toCents(closing);
  for (const tx of txs) {
    out.set(tx.id, fromCents(cents));
    const amount = toCents(String(tx.amount));
    cents += tx.type === "INCOME" ? -amount : amount;
  }
  return out;
}
