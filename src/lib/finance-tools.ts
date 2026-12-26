/** Các phép tính của trang Công cụ. Số tiền làm tròn đến đồng ở kết quả cuối. */

export interface GrowthPoint {
  year: number;
  value: number;
  contributed: number;
}
/** Góp đều cuối mỗi tháng, lãi nhập gốc hằng tháng */
export function compoundGrowth(input: { initial: number; monthly: number; annualRate: number; years: number }): GrowthPoint[] {
  const r = input.annualRate / 1200;
  const points: GrowthPoint[] = [{ year: 0, value: input.initial, contributed: input.initial }];
  let value = input.initial;
  for (let m = 1; m <= input.years * 12; m++) {
    value = value * (1 + r) + input.monthly;
    if (m % 12 === 0) points.push({ year: m / 12, value: Math.round(value), contributed: input.initial + input.monthly * m });
  }
  return points;
}

/** Số tiền đủ để sống bằng tiền rút mỗi năm (mặc định rút 4%) và số tháng để đạt được; null khi quá 100 năm */
export function financialFreedom(input: { spending: number; initial: number; monthly: number; annualRate: number; withdrawRate: number }): {
  target: number;
  months: number | null;
} {
  const target = Math.round((input.spending * 12) / (input.withdrawRate / 100));
  const r = input.annualRate / 1200;
  let value = input.initial;
  for (let m = 0; m <= 1200; m++) {
    if (value >= target) return { target, months: m };
    value = value * (1 + r) + input.monthly;
  }
  return { target, months: null };
}

export interface LoanInput {
  principal: number;
  months: number;
  /** Lãi suất ưu đãi trong `promoMonths` tháng đầu, sau đó là `rate` */
  promoRate: number;
  promoMonths: number;
  rate: number;
  method: "ANNUITY" | "LINEAR";
}
export interface LoanResult {
  rows: { month: number; principal: number; interest: number; payment: number; balance: number }[];
  totalInterest: number;
  firstPayment: number;
  highestPayment: number;
}
export function loanSchedule(input: LoanInput): LoanResult {
  const { principal, months } = input;
  const rows: LoanResult["rows"] = [];
  let balance = principal;
  let annuity = 0;
  for (let m = 1; m <= months; m++) {
    const r = (m <= input.promoMonths ? input.promoRate : input.rate) / 1200;
    const left = months - m + 1;
    // Trả góp đều được tính lại khi lãi suất đổi
    if (m === 1 || m === input.promoMonths + 1) annuity = r === 0 ? balance / left : (balance * r) / (1 - (1 + r) ** -left);
    const interest = balance * r;
    const part = m === months ? balance : input.method === "LINEAR" ? principal / months : annuity - interest;
    balance -= part;
    rows.push({ month: m, principal: Math.round(part), interest: Math.round(interest), payment: Math.round(part + interest), balance: Math.max(0, Math.round(balance)) });
  }
  const payments = rows.map((r) => r.payment);
  return { rows, totalInterest: rows.reduce((s, r) => s + r.interest, 0), firstPayment: payments[0] ?? 0, highestPayment: payments.reduce((a, b) => Math.max(a, b), 0) };
}

/** Giá trị sau `months` tháng của một khoản tiền theo lãi suất năm, lãi nhập gốc hằng tháng */
export const futureValue = (amount: number, annualRate: number, months: number) => Math.round(amount * (1 + annualRate / 1200) ** months);
