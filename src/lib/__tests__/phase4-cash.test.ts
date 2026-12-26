import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCashEvents, projectBalance, type CashEventInput } from "../cash-projection";
import { goalPace, goalTarget } from "../goal-pace";
import { withTotal } from "../net-worth";
import { daysBetween, depositInterest, maturityDate } from "../term-deposit";
import { toVNDateInputValue } from "../utils";

const now = new Date("2026-12-15T03:00:00Z");
const vn = (d: string) => new Date(`${d}T00:00:00+07:00`);
const base: CashEventInput = { now, days: 60, usdToVndRate: 26000, sources: [], subscriptions: [], debts: [], cards: [], deposits: [] };

describe("sổ tiết kiệm", () => {
  it("ngày đáo hạn lùi về cuối tháng khi tháng thiếu ngày", () => {
    assert.equal(toVNDateInputValue(maturityDate(vn("2026-08-31"), 6)), "2027-02-28");
    assert.equal(toVNDateInputValue(maturityDate(vn("2026-12-15"), 1)), "2027-01-15");
  });
  it("lãi đơn theo số ngày", () => {
    assert.equal(daysBetween(vn("2026-01-01"), vn("2027-01-01")), 365);
    assert.equal(depositInterest(100_000_000, 6, 365), 6_000_000);
    assert.equal(depositInterest(100_000_000, 6, -3), 0);
  });
});

describe("buildCashEvents", () => {
  it("hóa đơn quá hạn tính vào hôm nay, thu nhập quá hạn thì không", () => {
    const source = { amount: 100, frequency: "ONE_TIME", dayOfMonth: null, nextExpectedDate: vn("2026-12-10"), isActive: true, categoryId: null };
    const events = buildCashEvents({
      ...base,
      sources: [{ ...source, id: "a", name: "Điện", isBill: true }, { ...source, id: "b", name: "Thưởng", isBill: false }] as CashEventInput["sources"],
    });
    assert.deepEqual(events, [{ day: "2026-12-15", name: "Điện", amount: -100, kind: "BILL" }]);
  });
  it("trả góp thẻ: kỳ đã chốt nằm trong sao kê, các kỳ sau mỗi tháng một lần", () => {
    const events = buildCashEvents({
      ...base,
      cards: [{ name: "VIB", dueDate: vn("2026-12-20"), remainingDue: 500, dueDay: 20, installments: [{ name: "Máy", monthly: 100, remaining: 150 }] }],
    });
    assert.deepEqual(events.map((e) => [e.day, e.amount]), [["2026-12-20", -500], ["2027-01-20", -100]]);
  });
  it("đáo hạn sổ: tất toán trả gốc và lãi, tái tục cả hai thì không có tiền về", () => {
    const dep = { name: "S", principal: 1000, annualRate: 10, openedAt: vn("2025-12-20"), maturityAt: vn("2026-12-20") };
    assert.equal(buildCashEvents({ ...base, deposits: [{ ...dep, onMaturity: "CLOSE" }] })[0].amount, 1100);
    assert.equal(buildCashEvents({ ...base, deposits: [{ ...dep, onMaturity: "ROLL_PRINCIPAL" }] })[0].amount, 100);
    assert.equal(buildCashEvents({ ...base, deposits: [{ ...dep, onMaturity: "ROLL_ALL" }] }).length, 0);
  });
});

describe("projectBalance", () => {
  it("báo ngày đầu tiên hết tiền và số dư thấp nhất", () => {
    const events = [
      { day: "2026-12-17", name: "Nhà", amount: -80, kind: "BILL" as const },
      { day: "2026-12-19", name: "Lương", amount: 500, kind: "INCOME" as const },
    ];
    const p = projectBalance(100, events, 10, now, 5);
    assert.deepEqual(p.points.map((x) => x.balance), [100, 90, 0, -10, 480, 470]);
    assert.equal(p.crunchDay, "2026-12-18");
    assert.equal(p.lowest.balance, -10);
  });
});

describe("mục tiêu", () => {
  const c = (amount: number, day: string, goalWithdraw = false) => ({ amount, recordedAt: vn(day), goalWithdraw });
  it("trừ tiền đã rút khi tính tốc độ góp", () => {
    const pace = goalPace(
      { savedAmount: 300, targetAmount: 1000, deadline: vn("2027-06-15"), contributions: [c(400, "2026-12-01"), c(100, "2026-12-05", true)] },
      now
    )!;
    assert.equal(pace.monthlyActual, 300);
    assert.equal(pace.monthlyNeeded, 118);
    assert.equal(pace.onTrack, true);
  });
  it("đã đạt thì không gợi ý, chưa góp thì không có ngày dự kiến", () => {
    assert.equal(goalPace({ savedAmount: 10, targetAmount: 10, deadline: null, contributions: [] }, now), null);
    assert.equal(goalPace({ savedAmount: 0, targetAmount: 10, deadline: null, contributions: [] }, now)!.projectedAt, null);
  });
  it("quỹ khẩn cấp theo mức chi, chưa có dữ liệu thì giữ số đã nhập", () => {
    assert.equal(goalTarget({ targetAmount: 5, emergencyMonths: 6 }, 10), 60);
    assert.equal(goalTarget({ targetAmount: 5, emergencyMonths: 6 }, 0), 5);
  });
});

it("tài sản ròng gồm sổ tiết kiệm, trừ nợ và dư nợ thẻ", () => {
  assert.equal(withTotal({ cash: 10, goals: 5, deposits: 20, investments: 3, receivables: 2, cardDebt: 4, payables: 6 }).total, 30);
});
