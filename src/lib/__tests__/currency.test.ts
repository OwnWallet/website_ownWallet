import assert from "node:assert/strict";
import { it } from "node:test";
import { formatForeign, originalBalance } from "../currency";

it("số dư ngoại tệ cộng riêng giao dịch chưa có số gốc", () => {
  const w = { currency: "USD", balance: 2_500_000, openingOriginal: 100 };
  const tx = (type: string, amount: number, originalAmount: number | null, originalCurrency: string | null = "USD") => ({ type, amount, originalAmount, originalCurrency });
  assert.deepEqual(originalBalance(w, [tx("EXPENSE", 250_000, 10.5), tx("INCOME", 500_000, 20), tx("EXPENSE", 50_000, null, null), tx("EXPENSE", 30_000, 1, "EUR")]), { known: 109.5, missingVnd: -80_000 });
  assert.deepEqual(originalBalance({ ...w, openingOriginal: null }, []), { known: 0, missingVnd: 2_500_000 });
});
it("yên và won không có phần lẻ", () => {
  assert.equal(formatForeign(1234.5, "USD"), "1.234,5 USD");
  assert.equal(formatForeign(1234.5, "JPY"), "1.235 JPY");
});
