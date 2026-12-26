import type { ProjectionPoint } from "@/lib/cash-projection";
import { loanSchedule } from "@/lib/finance-tools";

export interface Scenario {
  /** Thay đổi thu nhập và chi sinh hoạt, tính theo % */
  incomeChange: number;
  spendingChange: number;
  /** Mua một món lớn: trả trước, phần còn lại trả góp */
  price: number;
  downPayment: number;
  months: number;
  annualRate: number;
  /** Đầu tư đều mỗi tháng */
  invest: number;
  investRate: number;
}
export interface WhatIfInput {
  /** Số dư từng ngày của dự báo hiện tại, 366 điểm */
  points: ProjectionPoint[];
  monthlyIncome: number;
  monthlySpending: number;
}
export interface WhatIfResult {
  rows: { month: number; base: number; cash: number; invested: number }[];
  monthlyPayment: number;
  totalInterest: number;
  /** Tháng đầu tiên hết tiền, null khi không bao giờ */
  brokeMonth: number | null;
  lowest: number;
  loanLeft: number;
}

/** So số dư khi giữ nguyên với khi áp dụng thay đổi. Sau 12 tháng đầu, dự báo gốc kéo dài theo mức tăng giảm trung bình của năm đầu. */
export function simulate(input: WhatIfInput, s: Scenario, horizon: number): WhatIfResult {
  const start = input.points[0]?.balance ?? 0;
  const yearEnd = input.points.at(-1)?.balance ?? start;
  const drift = (yearEnd - start) / 12;
  const base = (m: number) => (m <= 12 ? input.points[Math.min(input.points.length - 1, Math.round((m * 365) / 12))]?.balance ?? start : yearEnd + drift * (m - 12));

  const down = Math.min(s.downPayment, s.price);
  const loan = s.price - down > 0 && s.months > 0
    ? loanSchedule({ principal: s.price - down, months: s.months, promoRate: s.annualRate, promoMonths: 0, rate: s.annualRate, method: "ANNUITY" })
    : null;
  // Không trả góp thì trả hết ngay
  let delta = -(loan ? down : s.price);
  const monthly = (input.monthlyIncome * s.incomeChange) / 100 - (input.monthlySpending * s.spendingChange) / 100 - s.invest;
  let invested = 0;
  const rows = [{ month: 0, base: Math.round(start), cash: Math.round(start + delta), invested: 0 }];
  for (let m = 1; m <= horizon; m++) {
    delta += monthly - (loan?.rows[m - 1]?.payment ?? 0);
    invested = invested * (1 + s.investRate / 1200) + s.invest;
    rows.push({ month: m, base: Math.round(base(m)), cash: Math.round(base(m) + delta), invested: Math.round(invested) });
  }
  return {
    rows,
    monthlyPayment: loan?.firstPayment ?? 0,
    totalInterest: loan?.totalInterest ?? 0,
    brokeMonth: rows.find((r) => r.cash < 0)?.month ?? null,
    lowest: Math.min(...rows.map((r) => r.cash)),
    loanLeft: loan ? loan.rows[Math.min(horizon, s.months) - 1].balance : 0,
  };
}
