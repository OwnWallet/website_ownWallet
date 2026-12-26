import { addMoney, subMoney } from "@/lib/money";

export const BUDGET_GROUPS = ["NEEDS", "WANTS", "SAVINGS"] as const;
export type BudgetGroup = (typeof BUDGET_GROUPS)[number];
export const BUDGET_GROUP_LABEL: Record<BudgetGroup, string> = { NEEDS: "Thiết yếu", WANTS: "Mong muốn", SAVINGS: "Tiết kiệm" };
export const BUDGET_GROUP_TARGET: Record<BudgetGroup, number> = { NEEDS: 50, WANTS: 30, SAVINGS: 20 };

export const ROLLOVER_MODES = ["POSITIVE", "FULL", "NONE"] as const;
export type RolloverMode = (typeof ROLLOVER_MODES)[number];

const NEEDS_BY_DEFAULT = new Set(["Ăn uống", "Di chuyển", "Hóa đơn", "Nhà ở & Tiền trọ", "Giáo dục & Học tập", "Sức khỏe", "Bảo hiểm"]);

/** Nhóm người dùng đã chọn, chưa chọn thì đoán theo tên danh mục mặc định */
export function budgetGroupOf(category: { name: string; budgetGroup?: string | null }): BudgetGroup {
  const g = category.budgetGroup as BudgetGroup;
  if (BUDGET_GROUPS.includes(g)) return g;
  return NEEDS_BY_DEFAULT.has(category.name) ? "NEEDS" : "WANTS";
}

export interface BudgetPace {
  daysLeft: number;
  /** Mỗi ngày còn lại (tính cả hôm nay) chi tối đa bấy nhiêu thì vừa hạn mức */
  safePerDay: number;
  /** Chi tiêu cuối tháng nếu giữ nhịp hiện tại */
  projected: number;
  /** Phần vượt dự kiến, 0 nếu không vượt */
  projectedOver: number;
}

/** Vài ngày đầu tháng chưa đủ dữ liệu để dự báo: một khoản tiền nhà ngày 1 sẽ bị nhân 30 */
const MIN_DAYS_FOR_FORECAST = 5;

export function budgetPace(limit: number, spent: number, day: number, daysInMonth: number): BudgetPace {
  const daysLeft = daysInMonth - day + 1;
  const projected = day < MIN_DAYS_FOR_FORECAST ? spent : Math.round((spent / day) * daysInMonth);
  return {
    daysLeft,
    safePerDay: Math.max(0, Math.floor(subMoney(limit, spent) / daysLeft)),
    projected,
    projectedOver: Math.max(0, subMoney(projected, limit)),
  };
}

/** Số tiền chuyển sang tháng sau theo cấu hình của danh mục */
export function rolloverAmount(effectiveLimit: number, spent: number, mode: string | null | undefined, cap: number | null): number {
  if (mode === "NONE") return 0;
  const left = subMoney(effectiveLimit, spent);
  const carried = mode === "FULL" ? left : Math.max(0, left);
  return cap !== null && carried > cap ? cap : carried;
}

/** Tỷ lệ 50/30/20 trên thu nhập; phần chưa chi được tính là tiết kiệm */
export function groupShares(income: number, spending: { group: BudgetGroup; amount: number }[]): { group: BudgetGroup; amount: number; percent: number }[] {
  const total: Record<BudgetGroup, number> = { NEEDS: 0, WANTS: 0, SAVINGS: 0 };
  for (const s of spending) total[s.group] = addMoney(total[s.group], s.amount);
  total.SAVINGS = subMoney(income, addMoney(total.NEEDS, total.WANTS));
  return BUDGET_GROUPS.map((group) => ({ group, amount: total[group], percent: income > 0 ? (total[group] / income) * 100 : 0 }));
}
