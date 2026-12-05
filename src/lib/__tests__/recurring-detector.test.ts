import test from "node:test";
import assert from "node:assert/strict";
import {
  detectRecurring,
  upcomingRecurring,
  addMonthsVN,
  daysUntil,
  isPatternTracked,
  type RecurringTxInput,
} from "../recurring-detector";

/** 00:00 giờ VN của ngày y-m-d (m: 1-12) */
function vn(y: number, m: number, d: number, hour = 9): Date {
  return new Date(Date.UTC(y, m - 1, d, hour) - 7 * 3600 * 1000);
}

let seq = 0;
function tx(note: string, amount: number, date: Date, type = "EXPENSE", categoryId = "cat"): RecurringTxInput {
  return { id: String(++seq), note, type, amount, date, categoryId, walletId: "w1" };
}

test("detectRecurring", async (t) => {
  const now = vn(2026, 12, 5);

  await t.test("detects a monthly bill and predicts the next date", () => {
    const txs = [9, 10, 11].map((m) => tx("Thanh toan NETFLIX COM", 260000, vn(2026, m, 3)));
    const [p] = detectRecurring(txs, now);
    assert.equal(p.frequency, "MONTHLY");
    assert.equal(p.label, "Netflix Com");
    assert.equal(p.typicalAmount, 260000);
    assert.equal(p.dayOfMonth, 3);
    assert.equal(p.nextExpectedDate.toISOString(), vn(2026, 12, 3, 0).toISOString());
    assert.equal(p.amountVaries, false);
  });

  await t.test("detects monthly salary income", () => {
    const txs = [8, 9, 10, 11].map((m) => tx("LUONG THANG CONG TY ABC", 20000000, vn(2026, m, 28), "INCOME"));
    const [p] = detectRecurring(txs, now);
    assert.equal(p.type, "INCOME");
    assert.equal(p.frequency, "MONTHLY");
    assert.equal(p.occurrences, 4);
  });

  await t.test("variable utility bill is detected but flagged", () => {
    const amounts = [450000, 520000, 610000];
    const txs = [9, 10, 11].map((m, i) => tx("Tien dien EVN HCMC", amounts[i], vn(2026, m, 15)));
    const [p] = detectRecurring(txs, now);
    assert.equal(p.amountVaries, true);
    assert.equal(p.typicalAmount, 520000);
  });

  await t.test("detects weekly", () => {
    const txs = [0, 7, 14, 21].map((d) => tx("GRAB FOOD ORDER", 80000, new Date(vn(2026, 11, 7).getTime() + d * 86400000)));
    const [p] = detectRecurring(txs, now);
    assert.equal(p.frequency, "WEEKLY");
  });

  await t.test("ignores irregular merchants", () => {
    const dates = [vn(2026, 9, 1), vn(2026, 9, 4), vn(2026, 10, 20), vn(2026, 11, 2)];
    assert.equal(detectRecurring(dates.map((d) => tx("CIRCLE K STORE", 50000, d)), now).length, 0);
  });

  await t.test("ignores weekly visits with wildly different amounts", () => {
    const amounts = [50000, 400000, 120000, 900000];
    const txs = [0, 7, 14, 21].map((d, i) => tx("BACH HOA XANH", amounts[i], new Date(vn(2026, 11, 7).getTime() + d * 86400000)));
    assert.equal(detectRecurring(txs, now).length, 0);
  });

  await t.test("needs at least 3 occurrences", () => {
    const txs = [10, 11].map((m) => tx("SPOTIFY PREMIUM", 59000, vn(2026, m, 1)));
    assert.equal(detectRecurring(txs, now).length, 0);
  });

  await t.test("drops patterns that stopped", () => {
    const txs = [3, 4, 5].map((m) => tx("GYM CALIFORNIA", 900000, vn(2026, m, 10)));
    assert.equal(detectRecurring(txs, now).length, 0);
  });

  await t.test("ignores transfers", () => {
    const txs = [9, 10, 11].map((m) => tx("[TRANSFER] Chuyen tien TIET KIEM", 1000000, vn(2026, m, 1)));
    assert.equal(detectRecurring(txs, now).length, 0);
  });

  await t.test("same-day duplicates count once", () => {
    const txs = [9, 10, 11].flatMap((m) => [
      tx("TIEN NHA TRO", 2000000, vn(2026, m, 5)),
      tx("TIEN NHA TRO", 500000, vn(2026, m, 5, 15)),
    ]);
    const [p] = detectRecurring(txs, now);
    assert.equal(p.occurrences, 3);
    assert.equal(p.typicalAmount, 2500000);
  });
});

test("upcomingRecurring & helpers", () => {
  const now = vn(2026, 12, 1);
  const txs = [9, 10, 11].map((m) => tx("NETFLIX COM", 260000, vn(2026, m, 3)));
  const patterns = detectRecurring(txs, now);
  assert.equal(upcomingRecurring(patterns, now, 7).length, 1);
  assert.equal(upcomingRecurring(patterns, now, 1).length, 0);
  assert.equal(daysUntil(patterns[0].nextExpectedDate, now), 2);
  // 31/1 + 1 tháng → 28/2 (kẹp ngày cuối tháng)
  assert.equal(addMonthsVN(vn(2026, 1, 31), 1, 31).toISOString(), vn(2026, 2, 28, 0).toISOString());
});

test("isPatternTracked", () => {
  const now = vn(2026, 12, 1);
  const [p] = detectRecurring([9, 10, 11].map((m) => tx("NETFLIX COM", 260000, vn(2026, m, 3), "EXPENSE", "cat_ent")), now);
  assert.equal(isPatternTracked(p, []), false);
  assert.equal(isPatternTracked(p, [{ name: "Netflix com hàng tháng", amount: 1, isBill: true }]), true);
  assert.equal(isPatternTracked(p, [{ name: "Giải trí", amount: 250000, categoryId: "cat_ent", isBill: true }]), true);
  assert.equal(isPatternTracked(p, [{ name: "Giải trí", amount: 500000, categoryId: "cat_ent", isBill: true }]), false);
  assert.equal(isPatternTracked(p, [{ name: "Netflix", amount: 260000, isActive: false }]), false);
  // Nguồn thu (không phải hóa đơn) không tính cho khoản chi
  assert.equal(isPatternTracked(p, [{ name: "Netflix com", amount: 260000, isBill: false }]), false);
});
