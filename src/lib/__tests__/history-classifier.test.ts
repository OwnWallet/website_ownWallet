import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHistoryModel,
  predictFromHistory,
  applyHistorySuggestions,
  isFallbackCategoryName,
  tokenize,
  type HistoryTx,
  type HistoryApplicable,
} from "../history-classifier";

const FOOD = "cat_food";
const TRANSPORT = "cat_transport";
const UTIL = "cat_util";
const SALARY = "cat_salary";

const history: HistoryTx[] = [
  { note: "TT QR HIGHLANDS COFFEE Q1 FT26321", type: "EXPENSE", categoryId: FOOD },
  { note: "HIGHLANDS COFFEE NGUYEN HUE", type: "EXPENSE", categoryId: FOOD },
  { note: "GRAB*TRIP 123456", type: "EXPENSE", categoryId: TRANSPORT },
  { note: "GRAB*TRIP 998877", type: "EXPENSE", categoryId: TRANSPORT },
  { note: "Thanh toan tien dien EVN HCMC ky 11", type: "EXPENSE", categoryId: UTIL },
  { note: "Thanh toan tien nuoc SAWACO ky 11", type: "EXPENSE", categoryId: UTIL },
  { note: "Hoa don dien EVN thang 10", type: "EXPENSE", categoryId: UTIL },
  { note: "LUONG THANG 11 CONG TY ABC", type: "INCOME", categoryId: SALARY },
  { note: "[TRANSFER] Chuyển tiền sang Ví", type: "EXPENSE", categoryId: FOOD },
];

test("history classifier", async (t) => {
  const model = buildHistoryModel(history);

  await t.test("ignores transfers and rows without category", () => {
    assert.equal(model.size, 8);
    assert.equal(buildHistoryModel([{ note: "abc def", type: "EXPENSE", categoryId: null }]).size, 0);
  });

  await t.test("tokenize drops numbers, noise and tags", () => {
    assert.deepEqual(tokenize("[Tag: x] TT QR HIGHLANDS COFFEE FT26321"), ["HIGHLANDS", "COFFEE"]);
  });

  await t.test("predicts by merchant key", () => {
    const p = predictFromHistory(model, "TT HIGHLANDS COFFEE LE LOI", "EXPENSE");
    assert.equal(p?.categoryId, FOOD);
    assert.equal(p?.reason, "merchant");
    assert.ok((p?.confidence ?? 0) >= 0.8);
  });

  await t.test("respects transaction type", () => {
    assert.equal(predictFromHistory(model, "HIGHLANDS COFFEE", "INCOME"), null);
  });

  await t.test("falls back to tokens when merchant is new", () => {
    const p = predictFromHistory(model, "Chi tra hoa don dien EVN ky 12", "EXPENSE");
    assert.equal(p?.categoryId, UTIL);
  });

  await t.test("returns null for unknown text", () => {
    assert.equal(predictFromHistory(model, "abcxyz qwerty", "EXPENSE"), null);
  });

  await t.test("skips categories that no longer exist", () => {
    assert.equal(predictFromHistory(model, "HIGHLANDS COFFEE", "EXPENSE", new Set([TRANSPORT])), null);
  });

  await t.test("merchant with mixed history below 60% share is not trusted", () => {
    const mixed = buildHistoryModel([
      { note: "SHOPEE ORDER 1", type: "EXPENSE", categoryId: FOOD },
      { note: "SHOPEE ORDER 2", type: "EXPENSE", categoryId: TRANSPORT },
    ]);
    const p = predictFromHistory(mixed, "SHOPEE ORDER 3", "EXPENSE");
    assert.notEqual(p?.reason, "merchant");
  });
});

test("applyHistorySuggestions", async (t) => {
  const model = buildHistoryModel(history);
  const names = new Map([
    [FOOD, "Ăn uống"],
    [TRANSPORT, "Di chuyển"],
    [UTIL, "Hóa đơn & Tiện ích"],
    [SALARY, "Lương"],
  ]);

  await t.test("overrides parser guess for a known merchant", () => {
    const { transactions, appliedCount } = applyHistorySuggestions(
      [{ note: "GRAB*TRIP 555", type: "EXPENSE", categoryName: "Chi tiêu khác", confidence: 0.85 } as HistoryApplicable],
      model,
      names
    );
    assert.equal(appliedCount, 1);
    assert.equal(transactions[0].categoryName, "Di chuyển");
    assert.equal(transactions[0].categorySource, "history");
    assert.equal(transactions[0].suggestedCategoryName, "Di chuyển");
  });

  await t.test("never overrides user rules", () => {
    const { transactions, appliedCount } = applyHistorySuggestions(
      [{ note: "GRAB*TRIP 555", type: "EXPENSE", categoryName: "Công tác", confidence: 0.99, categorySource: "rule" as const }],
      model,
      names
    );
    assert.equal(appliedCount, 0);
    assert.equal(transactions[0].categoryName, "Công tác");
  });

  await t.test("token-based guess only replaces fallback categories", () => {
    const row = { note: "Chi tra hoa don dien EVN ky 12", type: "EXPENSE" as const, confidence: 0.95 };
    const kept = applyHistorySuggestions([{ ...row, categoryName: "Nhà ở" }], model, names);
    assert.equal(kept.transactions[0].categoryName, "Nhà ở");
    const replaced = applyHistorySuggestions([{ ...row, categoryName: "Chi tiêu khác" }], model, names);
    assert.equal(replaced.transactions[0].categoryName, "Hóa đơn & Tiện ích");
  });

  await t.test("no-op with empty history", () => {
    const empty = buildHistoryModel([]);
    const rows = [{ note: "GRAB", type: "EXPENSE" as const, categoryName: "X", confidence: 1 }];
    assert.equal(applyHistorySuggestions(rows, empty, names).transactions, rows);
  });
});

test("isFallbackCategoryName", () => {
  assert.equal(isFallbackCategoryName("Chi tiêu khác"), true);
  assert.equal(isFallbackCategoryName("Thu nhập khác"), true);
  assert.equal(isFallbackCategoryName("Ăn uống"), false);
});
