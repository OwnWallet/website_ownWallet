import { addMoney } from "@/lib/money";

export interface BudgetRow {
  month: number;
  year: number;
  limitAmount: number;
}

/**
 * Hạn mức mới khi gộp danh mục. Hạn mức có hiệu lực từ tháng đặt cho tới lần đặt sau (0 = dừng), nên tại mỗi mốc
 * của một trong hai bên phải cộng hạn mức đang có hiệu lực của cả hai, không chỉ cộng hai dòng cùng tháng.
 */
export function mergeBudgetRows(target: BudgetRow[], source: BudgetRow[]): BudgetRow[] {
  const ym = (r: { month: number; year: number }) => r.year * 12 + r.month;
  const inEffect = (rows: BudgetRow[], at: number) => {
    let latest: BudgetRow | null = null;
    for (const r of rows) if (ym(r) <= at && (!latest || ym(r) > ym(latest))) latest = r;
    return latest?.limitAmount ?? 0;
  };
  const marks = new Map([...target, ...source].map((r) => [ym(r), r]));
  return [...marks]
    .sort(([a], [b]) => a - b)
    .map(([at, r]) => ({ month: r.month, year: r.year, limitAmount: addMoney(inEffect(target, at), inEffect(source, at)) }));
}
