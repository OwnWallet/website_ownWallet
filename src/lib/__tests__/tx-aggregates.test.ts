import test from "node:test";
import assert from "node:assert/strict";

// tx-aggregates.ts nhập db (cần DATABASE_URL); chỉ kiểm phần thuần bằng cách nạp động với env giả.
process.env.DATABASE_URL ??= "postgres://mock:mock@localhost:5432/mock";

test("combineTypeSums", async () => {
  const { combineTypeSums } = await import("../tx-aggregates");
  const res = combineTypeSums(
    [
      { type: "INCOME", total: "1000000.50" },
      { type: "EXPENSE", total: "250000" },
      { type: "INVEST", total: "999" },
    ],
    [
      { type: "INCOME", total: "100000" },
      { type: "EXPENSE", total: "100000" },
    ]
  );
  assert.deepEqual(res, { income: 900000.5, expense: 150000 });
  assert.deepEqual(combineTypeSums([{ type: "INCOME", total: null }]), { income: 0, expense: 0 });
});

test("combineWalletStats splits real flows from transfers", async () => {
  const { combineWalletStats } = await import("../tx-aggregates");
  const stats = combineWalletStats(
    [
      { walletId: "w1", type: "INCOME", total: "5000000", n: 3 },
      { walletId: "w1", type: "EXPENSE", total: "1200000", n: 4 },
      { walletId: null, type: "EXPENSE", total: "50000", n: 1 },
    ],
    [
      { walletId: "w1", type: "INCOME", total: "1000000" },
      { walletId: "w1", type: "EXPENSE", total: "200000" },
    ]
  );
  const w1 = stats.get("w1")!;
  assert.equal(w1.txCount, 7);
  assert.equal(w1.income, 400000000); // xu: 4.000.000 ₫ thu thật
  assert.equal(w1.transferIn, 100000000);
  assert.equal(w1.expense, 100000000);
  assert.equal(w1.transferOut, 20000000);
  // số dư = income - expense + transferIn - transferOut (xu) = toàn bộ INCOME - toàn bộ EXPENSE
  assert.equal(w1.income - w1.expense + w1.transferIn - w1.transferOut, 380000000);
  assert.equal(stats.get("UNASSIGNED")!.expense, 5000000);
});
