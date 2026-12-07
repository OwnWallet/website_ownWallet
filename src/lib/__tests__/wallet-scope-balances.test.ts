import test from "node:test";
import assert from "node:assert/strict";

// tx-aggregates.ts nhập db (cần DATABASE_URL); chỉ kiểm phần thuần bằng cách nạp động với env giả.
process.env.DATABASE_URL ??= "postgres://mock:mock@localhost:5432/mock";

type Row = { walletId: string | null; type: string; total: string; n?: number };

async function load() {
  return import("../tx-aggregates");
}

const wallets = [
  { id: "bank", type: "BANK", name: "TPBank", balance: "1000000.10" },
  { id: "cash", type: "CASH", name: "Tiền mặt", balance: "200000.20" },
  { id: "card", type: "CREDIT", name: "Visa", balance: "0" },
  { id: "neg", type: "BANK", name: "Thấu chi", balance: "-50000" },
];

async function statsOf(all: Row[], transfers: Row[] = []) {
  const { combineWalletStats } = await load();
  return combineWalletStats(all, transfers);
}

test("computeWalletScopeBalances: ALL chỉ cộng BANK + CASH (kể cả số dư âm), tách dư nợ thẻ và chưa gán ví", async () => {
  const { computeWalletScopeBalances } = await load();
  const stats = await statsOf([
    { walletId: "bank", type: "INCOME", total: "0.20" },
    { walletId: "bank", type: "EXPENSE", total: "0.10" },
    { walletId: "card", type: "EXPENSE", total: "300000" },
    { walletId: null, type: "INCOME", total: "70000" },
    { walletId: null, type: "EXPENSE", total: "20000" },
  ]);
  const r = computeWalletScopeBalances(wallets, stats, "ALL");
  // 1.000.000,10 + 0,20 − 0,10 + 200.000,20 − 50.000 = 1.150.000,40 (không lệch số thực)
  assert.equal(r.walletTotal, 1150000.4);
  assert.equal(r.creditDebt, 300000);
  assert.equal(r.creditBalance, -300000);
  assert.equal(r.unassignedNet, 50000);
  assert.equal(r.scopeBalance, r.walletTotal);
  assert.equal(r.scopeKind, "ALL");
});

test("computeWalletScopeBalances: chuyển khoản 2 vế giữa ví không đổi tổng; trả nợ thẻ giảm tiền ví và dư nợ", async () => {
  const { computeWalletScopeBalances } = await load();
  // bank → cash 100k (2 vế) và bank trả thẻ 250k (2 vế)
  const all: Row[] = [
    { walletId: "bank", type: "EXPENSE", total: "350000" },
    { walletId: "cash", type: "INCOME", total: "100000" },
    { walletId: "card", type: "EXPENSE", total: "400000" },
    { walletId: "card", type: "INCOME", total: "250000" },
  ];
  const transfers: Row[] = [
    { walletId: "bank", type: "EXPENSE", total: "350000" },
    { walletId: "cash", type: "INCOME", total: "100000" },
    { walletId: "card", type: "INCOME", total: "250000" },
  ];
  const stats = await statsOf(all, transfers);
  const r = computeWalletScopeBalances(wallets, stats, "ALL");
  // 1.000.000,10 − 350.000 + 200.000,20 + 100.000 − 50.000
  assert.equal(r.walletTotal, 900000.3);
  // Thẻ: chi 400k, được trả 250k → nợ 150k
  assert.equal(r.creditDebt, 150000);
});

test("computeWalletScopeBalances: chuyển khoản 1 vế vẫn làm thay đổi số dư ví nguồn", async () => {
  const { computeWalletScopeBalances } = await load();
  const stats = await statsOf(
    [{ walletId: "bank", type: "EXPENSE", total: "100000" }],
    [{ walletId: "bank", type: "EXPENSE", total: "100000" }]
  );
  const r = computeWalletScopeBalances(wallets, stats, "ALL");
  assert.equal(r.walletTotal, 1050000.3);
});

test("computeWalletScopeBalances: phạm vi 1 ví / 1 thẻ / UNASSIGNED", async () => {
  const { computeWalletScopeBalances } = await load();
  const stats = await statsOf([
    { walletId: "cash", type: "EXPENSE", total: "0.20" },
    { walletId: "card", type: "EXPENSE", total: "120000" },
    { walletId: "card", type: "INCOME", total: "200000" },
    { walletId: null, type: "EXPENSE", total: "30000" },
  ]);

  const cash = computeWalletScopeBalances(wallets, stats, "cash");
  assert.equal(cash.scopeKind, "CASH");
  assert.equal(cash.walletTotal, 200000);
  assert.equal(cash.creditDebt, 0);
  assert.equal(cash.unassignedNet, 0);

  // Thẻ trả dư (số dư dương) → không có dư nợ
  const card = computeWalletScopeBalances(wallets, stats, "card");
  assert.equal(card.scopeKind, "CREDIT");
  assert.equal(card.walletTotal, 0);
  assert.equal(card.creditBalance, 80000);
  assert.equal(card.creditDebt, 0);
  assert.equal(card.scopeBalance, 80000);

  const un = computeWalletScopeBalances(wallets, stats, "UNASSIGNED");
  assert.equal(un.scopeKind, "UNASSIGNED");
  assert.equal(un.walletTotal, 0);
  assert.equal(un.scopeBalance, -30000);

  const unknown = computeWalletScopeBalances(wallets, stats, "does-not-exist");
  assert.equal(unknown.scopeKind, "NONE");
  assert.equal(unknown.scopeBalance, 0);
});

test("computeWalletScopeBalances: không có thống kê (toàn thời gian, đầu kỳ) = số dư ban đầu", async () => {
  const { computeWalletScopeBalances } = await load();
  const r = computeWalletScopeBalances(wallets, new Map(), "ALL");
  assert.equal(r.walletTotal, 1150000.3);
  assert.equal(r.creditDebt, 0);
});
