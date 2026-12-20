import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyUrgency,
  computeNextMonthForecast,
  daysUntilBilling,
  findDuplicateSubscription,
  getNextMonthInfo,
  getOccurrencesInMonth,
  isDueForBadge,
  isSafeHttpUrl,
  sumForecastLayers,
  toMonthlyEquivalentVnd,
  toVndAmount,
  vnYearMonth,
  type SubscriptionLike,
} from "../subscriptions";
import { SubscriptionSchema } from "../../schemas/subscription";

const sub = (p: Partial<SubscriptionLike>): SubscriptionLike => ({
  id: p.id ?? "s1",
  name: p.name ?? "Gói",
  serviceGroup: p.serviceGroup ?? "OTHER",
  amount: p.amount ?? 100000,
  currency: p.currency ?? "VND",
  exchangeRate: p.exchangeRate ?? null,
  billingCycle: p.billingCycle ?? "MONTHLY",
  billingDay: p.billingDay ?? null,
  nextBillingDate: p.nextBillingDate ?? new Date("2027-01-10T00:00:00Z"),
  remindDaysBefore: p.remindDaysBefore ?? 3,
  autoRenew: p.autoRenew ?? true,
  status: p.status ?? "ACTIVE",
  categoryId: p.categoryId ?? null,
});

describe("Quy đổi tiền tệ gói đăng ký", () => {
  it("USD × tỷ giá mặc định, không sai số dấu phẩy động", () => {
    assert.equal(toVndAmount({ amount: 19.99, currency: "USD" }, 25500), 509745);
    assert.equal(toVndAmount({ amount: 20, currency: "USD" }, 25500), 510000);
  });
  it("tỷ giá riêng của gói được ưu tiên", () => {
    assert.equal(toVndAmount({ amount: 20, currency: "USD", exchangeRate: 26300 }, 25500), 526000);
  });
  it("VNĐ giữ nguyên, tỷ giá không ảnh hưởng", () => {
    assert.equal(toVndAmount({ amount: 260000, currency: "VND", exchangeRate: 99999 }, 25500), 260000);
  });
  it("quy về bình quân tháng theo chu kỳ", () => {
    const m = (amount: number, billingCycle: SubscriptionLike["billingCycle"]) =>
      toMonthlyEquivalentVnd({ amount, currency: "VND", billingCycle }, 25500);
    assert.equal(m(1200000, "YEARLY"), 100000);
    assert.equal(m(300000, "QUARTERLY"), 100000);
    assert.equal(m(100000, "WEEKLY"), 433333);
  });
});

describe("Lịch thanh toán theo giờ VN", () => {
  it("ngày 31 lùi về cuối tháng 2", () => {
    const d = getOccurrencesInMonth(new Date("2027-01-31T00:00:00Z"), "MONTHLY", 31, 2027, 2);
    assert.equal(d.length, 1);
    assert.deepEqual(vnYearMonth(d[0]), { year: 2027, month: 2, day: 28 });
  });
  it("gói tuần có 5 kỳ trong tháng 1/2027", () => {
    assert.equal(getOccurrencesInMonth(new Date("2027-01-01T00:00:00Z"), "WEEKLY", null, 2027, 1).length, 5);
  });
  it("gói quá hạn từ lâu vẫn tiến đúng tới kỳ trong tháng cần xem", () => {
    const d = getOccurrencesInMonth(new Date("2026-10-05T00:00:00Z"), "MONTHLY", 5, 2027, 1);
    assert.equal(d.length, 1);
    assert.equal(vnYearMonth(d[0]).day, 5);
  });
  it("gói năm không rơi vào tháng khác", () => {
    assert.equal(getOccurrencesInMonth(new Date("2027-03-10T00:00:00Z"), "YEARLY", 10, 2027, 1).length, 0);
  });
  it("tháng sau tính theo giờ VN (31/12 23:30 VN đã là tháng 1)", () => {
    // 2026-12-31T17:30Z = 01/01/2027 00:30 giờ VN → tháng sau là tháng 2/2027
    const m = getNextMonthInfo(new Date("2026-12-31T17:30:00Z"));
    assert.deepEqual([m.year, m.month], [2027, 2]);
  });
});

describe("Nhắc thời hạn trả", () => {
  const now = new Date("2026-12-20T05:00:00Z"); // 20/12 12:00 VN
  it("đếm ngày theo lịch VN, không theo UTC", () => {
    // 00:30 ngày 21/12 giờ VN — hạn 21/12 → 0 ngày
    assert.equal(daysUntilBilling(new Date("2026-12-21T00:00:00Z"), new Date("2026-12-20T17:30:00Z")), 0);
  });
  it("phân loại mức độ khẩn", () => {
    const u = (iso: string, extra: Partial<SubscriptionLike> = {}) =>
      classifyUrgency(sub({ nextBillingDate: new Date(iso), ...extra }), now);
    assert.equal(u("2026-12-18T00:00:00Z"), "OVERDUE");
    assert.equal(u("2026-12-20T00:00:00Z"), "DUE_TODAY");
    assert.equal(u("2026-12-22T00:00:00Z"), "URGENT");
    assert.equal(u("2026-12-25T00:00:00Z"), "UPCOMING_WEEK");
    assert.equal(u("2027-01-10T00:00:00Z"), "UPCOMING_MONTH");
    assert.equal(u("2027-03-10T00:00:00Z"), "LATER");
    assert.equal(u("2026-12-18T00:00:00Z", { status: "PAUSED" }), "INACTIVE");
  });
  it("badge: gói đang dùng / dùng thử trong 3 ngày, bỏ gói đã hủy", () => {
    const d = new Date("2026-12-23T00:00:00Z");
    assert.equal(isDueForBadge(sub({ nextBillingDate: d, remindDaysBefore: 0 }), now), true);
    assert.equal(isDueForBadge(sub({ nextBillingDate: d, status: "TRIAL" }), now), true);
    assert.equal(isDueForBadge(sub({ nextBillingDate: d, status: "CANCELLED" }), now), false);
    assert.equal(isDueForBadge(sub({ nextBillingDate: new Date("2026-12-30T00:00:00Z") }), now), false);
  });
});

describe("Chống trùng hóa đơn [BILL] với gói đăng ký", () => {
  const subs = [sub({ id: "n", name: "Netflix Premium", amount: 260000, categoryId: "c-ent" })];
  it("trùng theo tên (bỏ tiền tố [BILL], bỏ dấu)", () => {
    assert.equal(findDuplicateSubscription({ name: "[BILL] Netflix", amount: 999, categoryId: null }, subs, 25500)?.id, "n");
  });
  it("trùng theo danh mục + số tiền lệch ≤ 15%", () => {
    assert.equal(findDuplicateSubscription({ name: "Phim", amount: 280000, categoryId: "c-ent" }, subs, 25500)?.id, "n");
    assert.equal(findDuplicateSubscription({ name: "Phim", amount: 400000, categoryId: "c-ent" }, subs, 25500), undefined);
  });
  it("tên quá ngắn không khớp bừa", () => {
    const s2 = [sub({ id: "a", name: "AI" })];
    assert.equal(findDuplicateSubscription({ name: "AI tools Pro", amount: 1, categoryId: null }, s2, 25500), undefined);
  });
});

describe("Dự tính chi phí tháng sau (3 lớp)", () => {
  const now = new Date("2026-12-20T05:00:00Z");
  const base = {
    now,
    usdToVndRate: 25500,
    subscriptions: [
      sub({ id: "claude", name: "Claude Pro", serviceGroup: "AI", amount: 20, currency: "USD", billingDay: 25, nextBillingDate: new Date("2026-12-25T00:00:00Z") }),
      sub({ id: "netflix", name: "Netflix", serviceGroup: "ENTERTAINMENT", amount: 260000, billingDay: 10, nextBillingDate: new Date("2027-01-10T00:00:00Z") }),
      sub({ id: "domain", name: "Tên miền", serviceGroup: "CLOUD_DEV", amount: 300000, billingCycle: "YEARLY", billingDay: 1, nextBillingDate: new Date("2027-06-01T00:00:00Z") }),
      sub({ id: "paused", name: "Spotify", amount: 59000, status: "PAUSED", nextBillingDate: new Date("2027-01-03T00:00:00Z") }),
      sub({ id: "trial", name: "Cursor", amount: 20, currency: "USD", status: "TRIAL", autoRenew: false, nextBillingDate: new Date("2027-01-04T00:00:00Z") }),
    ],
    cashFlowSources: [
      { id: "b1", name: "[BILL] Netflix", amount: 260000, frequency: "MONTHLY" as const, dayOfMonth: 10, nextExpectedDate: new Date("2027-01-10T00:00:00Z"), isActive: true, isBill: true },
      { id: "b2", name: "Tiền nhà", amount: 3000000, frequency: "MONTHLY" as const, dayOfMonth: 5, nextExpectedDate: new Date("2027-01-05T00:00:00Z"), isActive: true, isBill: true },
      { id: "i1", name: "Lương", amount: 20000000, frequency: "MONTHLY" as const, dayOfMonth: 10, nextExpectedDate: new Date("2027-01-10T00:00:00Z"), isActive: true, isBill: false },
    ],
    installments: [
      { id: "ins", name: "iPhone", principal: 3000000, months: 3, feeAmount: 0, startDate: new Date("2026-11-10T00:00:00Z"), statementDay: 15 },
    ],
    debts: [
      { id: "d1", person: "Anh B", amount: 5000000, paidAmount: 1000000, direction: "OWE", status: "PENDING", dueDate: new Date("2027-01-15T00:00:00Z") },
      { id: "d2", person: "Chị C", amount: 2000000, paidAmount: 2000000, direction: "OWE", status: "PAID", dueDate: new Date("2027-01-15T00:00:00Z") },
      { id: "d3", person: "Em D", amount: 1000000, paidAmount: 0, direction: "LEND", status: "PENDING", dueDate: new Date("2027-01-15T00:00:00Z") },
    ],
    transactions: ["2026-09-15", "2026-10-15", "2026-11-15"].flatMap((d) => [
      { amount: 10000000, type: "EXPENSE", recordedAt: new Date(`${d}T05:00:00Z`), categoryType: "EXPENSE" },
      { amount: 5000000, type: "EXPENSE", recordedAt: new Date(`${d}T05:00:00Z`), isTransfer: true },
      { amount: 2000000, type: "EXPENSE", recordedAt: new Date(`${d}T05:00:00Z`), categoryType: "DEBT" },
    ]).concat([{ amount: 99000000, type: "EXPENSE", recordedAt: new Date("2026-12-05T05:00:00Z"), categoryType: "EXPENSE" }]),
  };

  const f = computeNextMonthForecast(base);

  it("tháng dự tính là tháng 1/2027", () => {
    assert.equal(f.month.label, "Tháng 1/2027");
  });
  it("Lớp 1: gói đang tính phí + hóa đơn, bỏ hóa đơn trùng gói, bỏ gói tạm dừng / dùng thử không gia hạn", () => {
    assert.equal(f.layer1.total, 510000 + 260000 + 3000000);
    const dup = f.layer1.items.find((i) => i.id === "b1");
    assert.equal(dup?.duplicateOf, "Netflix");
    assert.ok(!f.layer1.items.some((i) => i.id === "paused" || i.id === "trial" || i.id === "domain"));
    assert.equal(f.layer1.aiTotal, 510000);
    // Bình quân tháng gồm cả gói năm (300k/12) và hóa đơn không trùng
    assert.equal(f.layer1.monthlyNormalizedTotal, 510000 + 260000 + 25000 + 3000000);
  });
  it("Lớp 2: kỳ trả góp rơi vào tháng sau + nợ phải trả còn lại đến hạn", () => {
    const ins = f.layer2.items.find((i) => i.id === "ins");
    assert.equal(ins?.vndAmount, 1000000);
    assert.equal(f.layer2.items.find((i) => i.id === "d1")?.vndAmount, 4000000);
    assert.ok(!f.layer2.items.some((i) => i.id === "d2" || i.id === "d3"));
    assert.equal(f.layer2.total, 5000000);
  });
  it("Lớp 3: bình quân chi thật 3 tháng đủ (bỏ chuyển khoản, nợ, tháng hiện tại) trừ phần cố định", () => {
    assert.equal(f.layer3.avgMonthlyTotalExpense, 10000000);
    assert.equal(f.layer3.estimatedFixedOverlap, 3795000);
    assert.equal(f.layer3.estimatedVariableSpending, 6205000);
  });
  it("thu nhập & cân đối", () => {
    assert.deepEqual(f.income, { expected: 20000000, source: "CASH_FLOW" });
    assert.equal(f.projectedTotalAllLayers, 3770000 + 5000000 + 6205000);
    assert.equal(f.projectedNetBalance, 20000000 - 14975000);
    assert.equal(sumForecastLayers(f, { fixed: true, commitments: false, variable: false }), 3770000);
  });
  it("không khai báo nguồn thu → bình quân thu 3 tháng", () => {
    const g = computeNextMonthForecast({
      ...base,
      cashFlowSources: [],
      transactions: [
        { amount: 12000000, type: "INCOME", recordedAt: new Date("2026-10-05T05:00:00Z"), categoryType: "INCOME" },
        { amount: 18000000, type: "INCOME", recordedAt: new Date("2026-11-05T05:00:00Z"), categoryType: "INCOME" },
        { amount: 50000000, type: "INCOME", recordedAt: new Date("2026-11-06T05:00:00Z"), isTransfer: true },
      ],
    });
    assert.deepEqual(g.income, { expected: 15000000, source: "HISTORY_AVG" });
  });
});

describe("Bảo mật link quản lý gói", () => {
  it("chỉ cho http/https", () => {
    assert.equal(isSafeHttpUrl("https://claude.ai/settings/billing"), true);
    assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
    assert.equal(isSafeHttpUrl("data:text/html,x"), false);
    assert.equal(isSafeHttpUrl(null), false);
  });
  it("schema chặn link nguy hiểm và chuẩn hóa ô trống", () => {
    const base = { name: "X", amount: "20", nextBillingDate: "2027-01-10" };
    assert.equal(SubscriptionSchema.safeParse({ ...base, cancelUrl: "javascript:alert(1)" }).success, false);
    const ok = SubscriptionSchema.parse({ ...base, cancelUrl: "", exchangeRate: "", autoRenew: "false", walletId: "" });
    assert.equal(ok.cancelUrl, null);
    assert.equal(ok.exchangeRate, null);
    assert.equal(ok.autoRenew, false);
    assert.equal(ok.walletId, null);
    assert.equal(SubscriptionSchema.safeParse({ ...base, serviceGroup: "HACK" }).success, false);
  });
});
