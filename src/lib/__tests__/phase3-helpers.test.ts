import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { budgetPace, groupShares, rolloverAmount } from "../budget-insights";
import { mergeBudgetRows } from "../category-merge";
import { matchesQuery } from "../fuzzy";
import { shiftMonthQuery } from "../month-nav";
import { buildNotices } from "../notifications";
import { isMoneyText } from "../privacy";
import { runningBalances } from "../running-balance";
import { validateSplit } from "../split";

describe("mergeBudgetRows", () => {
  it("cộng hạn mức đang có hiệu lực của cả hai danh mục tại mỗi mốc", () => {
    const target = [{ month: 1, year: 2026, limitAmount: 100 }];
    const source = [{ month: 3, year: 2026, limitAmount: 50 }, { month: 5, year: 2026, limitAmount: 0 }];
    assert.deepEqual(mergeBudgetRows(target, source), [
      { month: 1, year: 2026, limitAmount: 100 },
      { month: 3, year: 2026, limitAmount: 150 },
      { month: 5, year: 2026, limitAmount: 100 },
    ]);
  });
});

describe("runningBalances", () => {
  it("tính lùi từ số dư cuối kỳ", () => {
    const map = runningBalances(
      [{ id: "c", type: "EXPENSE", amount: "30.5" }, { id: "b", type: "INCOME", amount: 100 }, { id: "a", type: "EXPENSE", amount: 20 }],
      149.5
    );
    assert.deepEqual([map.get("c"), map.get("b"), map.get("a")], [149.5, 180, 80]);
  });
});

describe("shiftMonthQuery", () => {
  const now = new Date("2026-12-15T03:00:00Z");
  it("qua năm mới và giữ tham số khác", () => {
    assert.equal(shiftMonthQuery("?wallet=w1&page=3", 1, now), "wallet=w1&month=1&year=2027");
    assert.equal(shiftMonthQuery("?month=1&year=2026", -1, now), "month=12&year=2025");
  });
  it("xem cả năm thì đổi năm", () => {
    assert.equal(shiftMonthQuery("?month=ALL&year=2026", -1, now), "month=ALL&year=2025");
  });
});

describe("matchesQuery / isMoneyText", () => {
  it("tìm không cần dấu", () => {
    assert.ok(matchesQuery("Ngân sách", "ngan sach"));
    assert.ok(matchesQuery("Đầu tư", "dau"));
    assert.ok(!matchesQuery("Ví", "ngan"));
  });
  it("nhận ra số tiền, bỏ qua ngày tháng và số lượng", () => {
    for (const s of ["1.250.000 ₫", "+12,5tr", "$20", "50k", "-1.000đ"]) assert.ok(isMoneyText(s), s);
    for (const s of ["26/12/2026", "12 giao dịch", "3 kỳ", "80%"]) assert.ok(!isMoneyText(s), s);
  });
});

describe("buildNotices", () => {
  it("việc quá hạn đứng trước, bỏ mục chưa tới ngưỡng", () => {
    const out = buildNotices(
      {
        budgets: [{ id: "b1", name: "Ăn uống", percent: 85, spent: 85, limit: 100 }, { id: "b2", name: "Khác", percent: 10, spent: 1, limit: 10 }],
        cards: [],
        debts: [{ id: "d1", person: "An", direction: "OWE", remaining: 5, daysUntilDue: -2 }, { id: "d2", person: "B", direction: "OWE", remaining: 5, daysUntilDue: 30 }],
        subscriptions: [],
        sources: [],
      },
      String
    );
    assert.deepEqual(out.map((n) => n.id), ["debt-d1", "budget-b1"]);
  });
});

describe("budget-insights", () => {
  it("nhịp chi: chia phần còn lại cho số ngày kể cả hôm nay", () => {
    assert.deepEqual(budgetPace(3_000_000, 1_500_000, 10, 30), { daysLeft: 21, safePerDay: 71428, projected: 4_500_000, projectedOver: 1_500_000 });
    assert.equal(budgetPace(3_000_000, 2_000_000, 1, 30).projectedOver, 0);
    assert.equal(budgetPace(100, 200, 10, 30).safePerDay, 0);
  });
  it("cộng dồn theo cấu hình và trần", () => {
    assert.equal(rolloverAmount(100, 40, "POSITIVE", null), 60);
    assert.equal(rolloverAmount(100, 140, "POSITIVE", null), 0);
    assert.equal(rolloverAmount(100, 140, "FULL", 10), -40);
    assert.equal(rolloverAmount(100, 40, "FULL", 10), 10);
    assert.equal(rolloverAmount(100, 40, "NONE", null), 0);
  });
  it("50/30/20: phần chưa chi là tiết kiệm", () => {
    const s = groupShares(1000, [{ group: "NEEDS", amount: 500 }, { group: "WANTS", amount: 200 }]);
    assert.deepEqual(s.map((x) => x.percent), [50, 20, 30]);
  });
});

describe("validateSplit", () => {
  it("tổng các phần phải khớp", () => {
    assert.equal(validateSplit(100.3, [100.1, 0.2]), null);
    assert.ok(validateSplit(100, [60, 30]));
    assert.ok(validateSplit(100, [100]));
    assert.ok(validateSplit(100, [110, -10]));
  });
});
