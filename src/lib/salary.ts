/**
 * Lương gross ↔ net theo quy định đang áp dụng:
 * - Luật Thuế TNCN 109/2025/QH15 và Nghị quyết 110/2025/UBTVQH15: biểu 5 bậc, giảm trừ 15,5 triệu và 6,2 triệu mỗi người phụ thuộc.
 * - Lương cơ sở 2,53 triệu từ 1/7/2026 (Nghị định 161/2026/NĐ-CP): trần đóng BHXH, BHYT bằng 20 lần.
 * - Lương tối thiểu vùng (Nghị định 293/2025, thay bằng Nghị định 399/2026 từ 1/1/2027): trần đóng BHTN bằng 20 lần.
 */
export const SELF_DEDUCTION = 15_500_000;
export const DEPENDENT_DEDUCTION = 6_200_000;
const BASE_SALARY = 2_530_000;
const MIN_WAGE: Record<number, [number, number, number, number]> = {
  2026: [5_310_000, 4_730_000, 4_140_000, 3_700_000],
  2027: [5_700_000, 5_080_000, 4_450_000, 4_040_000],
};
/** [đến mức, thuế suất] theo thu nhập tính thuế mỗi tháng */
const BRACKETS: [number, number][] = [[10_000_000, 0.05], [30_000_000, 0.1], [60_000_000, 0.2], [100_000_000, 0.3], [Infinity, 0.35]];

export type Region = 1 | 2 | 3 | 4;
export interface SalaryOptions {
  dependents: number;
  region: Region;
  year: number;
}
export interface Salary {
  gross: number;
  social: number;
  health: number;
  unemployment: number;
  taxable: number;
  tax: number;
  net: number;
}

export function incomeTax(taxable: number): number {
  let tax = 0;
  let from = 0;
  for (const [to, rate] of BRACKETS) {
    if (taxable <= from) break;
    tax += (Math.min(taxable, to) - from) * rate;
    from = to;
  }
  return Math.round(tax);
}

export function grossToNet(gross: number, { dependents, region, year }: SalaryOptions): Salary {
  const wages = MIN_WAGE[year <= 2026 ? 2026 : 2027];
  const socialBase = Math.min(gross, 20 * BASE_SALARY);
  const social = Math.round(socialBase * 0.08);
  const health = Math.round(socialBase * 0.015);
  const unemployment = Math.round(Math.min(gross, 20 * wages[region - 1]) * 0.01);
  const taxable = Math.max(0, gross - social - health - unemployment - SELF_DEDUCTION - dependents * DEPENDENT_DEDUCTION);
  const tax = incomeTax(taxable);
  return { gross, social, health, unemployment, taxable, tax, net: gross - social - health - unemployment - tax };
}

/** Lương gross nhỏ nhất cho lương net tối thiểu bằng số đã nhập */
export function netToGross(net: number, options: SalaryOptions): Salary {
  let low = net;
  let high = net * 2 + 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (grossToNet(mid, options).net >= net) high = mid;
    else low = mid + 1;
  }
  return grossToNet(low, options);
}
