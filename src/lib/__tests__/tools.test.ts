import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compoundGrowth, financialFreedom, futureValue, loanSchedule } from "../finance-tools";
import { grossToNet, incomeTax, netToGross } from "../salary";

const opt = { dependents: 0, region: 1, year: 2026 } as const;

describe("lương", () => {
  it("thuế lũy tiến 5 bậc", () => {
    assert.equal(incomeTax(0), 0);
    assert.equal(incomeTax(10_000_000), 500_000);
    assert.equal(incomeTax(30_000_000), 2_500_000);
    assert.equal(incomeTax(60_000_000), 8_500_000);
    assert.equal(incomeTax(100_000_000), 20_500_000);
    assert.equal(incomeTax(110_000_000), 24_000_000);
  });
  it("gross 30 triệu, không người phụ thuộc", () => {
    const s = grossToNet(30_000_000, opt);
    assert.deepEqual([s.social, s.health, s.unemployment], [2_400_000, 450_000, 300_000]);
    assert.equal(s.taxable, 11_350_000);
    assert.equal(s.tax, 635_000);
    assert.equal(s.net, 26_215_000);
  });
  it("lương cao chạm trần bảo hiểm, trần thất nghiệp đổi theo năm", () => {
    const s = grossToNet(200_000_000, opt);
    assert.deepEqual([s.social, s.health, s.unemployment], [4_048_000, 759_000, 1_062_000]);
    assert.equal(grossToNet(200_000_000, { ...opt, year: 2027 }).unemployment, 1_140_000);
  });
  it("net → gross → net khớp lại", () => {
    for (const net of [8_000_000, 26_215_000, 75_000_000, 150_000_000]) {
      const s = netToGross(net, { ...opt, dependents: 1 });
      assert.ok(s.net >= net && s.net - net <= 1);
    }
    assert.equal(netToGross(26_215_000, opt).gross, 30_000_000);
  });
});

describe("lãi kép và vay", () => {
  it("lãi kép", () => {
    assert.equal(futureValue(100, 0, 12), 100);
    assert.equal(futureValue(1_000_000, 12, 12), 1_126_825);
    const g = compoundGrowth({ initial: 0, monthly: 1_000_000, annualRate: 0, years: 2 });
    assert.deepEqual(g.at(-1), { year: 2, value: 24_000_000, contributed: 24_000_000 });
  });
  it("tự do tài chính", () => {
    assert.deepEqual(financialFreedom({ spending: 10, initial: 0, monthly: 100, annualRate: 0, withdrawRate: 4 }), { target: 3000, months: 30 });
    assert.equal(financialFreedom({ spending: 10, initial: 0, monthly: 0, annualRate: 0, withdrawRate: 4 }).months, null);
  });
  it("trả góp đều và dư nợ giảm dần", () => {
    const base = { principal: 120_000_000, months: 12, promoRate: 12, promoMonths: 0, rate: 12 };
    const a = loanSchedule({ ...base, method: "ANNUITY" });
    assert.equal(a.firstPayment, 10_661_855);
    assert.equal(a.rows.at(-1)!.balance, 0);
    const l = loanSchedule({ ...base, method: "LINEAR" });
    assert.equal(l.firstPayment, 11_200_000);
    assert.equal(l.totalInterest, 7_800_000);
  });
  it("lãi thả nổi sau ưu đãi làm khoản trả tăng", () => {
    const l = loanSchedule({ principal: 1_000_000_000, months: 240, promoRate: 6, promoMonths: 12, rate: 11, method: "ANNUITY" });
    assert.ok(l.rows[12].payment > l.rows[11].payment);
    assert.equal(l.rows.at(-1)!.balance, 0);
  });
});
