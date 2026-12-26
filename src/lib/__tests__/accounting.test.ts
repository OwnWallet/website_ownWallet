import test from "node:test";
import assert from "node:assert/strict";
import { isRealFlow, sumIncomeExpense } from "../finance";
import { toMonthlyAmount } from "../cash-flow-dates";

test("isRealFlow: loại chuyển khoản, tiết kiệm, đầu tư, nợ", () => {
  const exp = { type: "EXPENSE", note: "x" };
  assert.equal(isRealFlow(exp, "EXPENSE"), true);
  assert.equal(isRealFlow({ type: "INCOME", note: null }, "INCOME"), true);
  // Hoàn tiền (THU trong danh mục chi) vẫn là dòng tiền thật
  assert.equal(isRealFlow({ type: "INCOME" }, "EXPENSE"), true);
  assert.equal(isRealFlow(exp, undefined), true);
  for (const type of ["SAVINGS", "INVEST", "DEBT"]) assert.equal(isRealFlow(exp, type), false, type);
  const transfer = { type: "EXPENSE", note: "[TRANSFER] sang ví B" };
  assert.equal(isRealFlow(transfer, "EXPENSE"), false);
  assert.equal(isRealFlow(transfer, "EXPENSE", { includeTransfers: true }), true);
  assert.equal(isRealFlow({ type: "OTHER" }, "EXPENSE"), false);
});

test("nạp 50 triệu vào mục tiêu không bị tính là chi tiêu", () => {
  const rows = [
    { type: "EXPENSE", amount: "50000000", cat: "SAVINGS" },
    { type: "EXPENSE", amount: "200000", cat: "EXPENSE" },
    { type: "INCOME", amount: "30000000", cat: "DEBT" },
  ];
  assert.deepEqual(sumIncomeExpense(rows.filter((r) => isRealFlow(r, r.cat))), { income: 0, expense: 200000, net: -200000 });
});

test("quy đổi khoản định kỳ ra tháng", () => {
  assert.equal(toMonthlyAmount(1200, "MONTHLY"), 1200);
  assert.equal(toMonthlyAmount(1200, "WEEKLY"), 5200);
  assert.equal(toMonthlyAmount(1200, "BIWEEKLY"), 2600);
  assert.equal(toMonthlyAmount(1200, "QUARTERLY"), 400);
  assert.equal(toMonthlyAmount(1200, "YEARLY"), 100);
  assert.equal(toMonthlyAmount(1200, "ONE_TIME"), 0);
});
