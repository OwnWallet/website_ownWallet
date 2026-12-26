import { subMoney, sumMoney } from "@/lib/money";

const DAY = 86_400_000;
const MONTH = 30.44 * DAY;

/** Quỹ khẩn cấp: mục tiêu = số tháng × mức chi trung bình; chưa có dữ liệu chi thì giữ số đã nhập */
export function goalTarget(goal: { targetAmount: number; emergencyMonths?: number | null }, monthlySpending: number): number {
  return goal.emergencyMonths && monthlySpending > 0 ? goal.emergencyMonths * monthlySpending : goal.targetAmount;
}

export interface GoalPace {
  /** Cần góp mỗi tháng để kịp hạn; null khi không có hạn hoặc đã quá hạn */
  monthlyNeeded: number | null;
  /** Góp ròng trung bình mỗi tháng trong 90 ngày gần nhất */
  monthlyActual: number;
  /** Ngày dự kiến đạt với tốc độ hiện tại */
  projectedAt: Date | null;
  onTrack: boolean | null;
}

export function goalPace(
  goal: { savedAmount: number; targetAmount: number; deadline: Date | null; contributions: { amount: number; recordedAt: Date; goalWithdraw: boolean }[] },
  now = new Date()
): GoalPace | null {
  const remaining = subMoney(goal.targetAmount, goal.savedAmount);
  if (remaining <= 0) return null;

  const recent = goal.contributions.filter((c) => c.recordedAt.getTime() > now.getTime() - 90 * DAY && c.recordedAt <= now);
  const net = sumMoney(recent.map((c) => (c.goalWithdraw ? -c.amount : c.amount)));
  const first = Math.min(...goal.contributions.map((c) => c.recordedAt.getTime()), now.getTime());
  const months = Math.min(3, Math.max(1, (now.getTime() - first) / MONTH));
  const monthlyActual = Math.max(0, Math.round(net / months));

  const monthsLeft = goal.deadline ? (goal.deadline.getTime() - now.getTime()) / MONTH : null;
  const monthlyNeeded = monthsLeft !== null && monthsLeft > 0 ? Math.ceil(remaining / Math.max(1, monthsLeft)) : null;
  // Quá 50 năm thì coi như không có ngày dự kiến
  const projectedMonths = monthlyActual > 0 ? remaining / monthlyActual : Infinity;
  const projectedAt = projectedMonths < 600 ? new Date(now.getTime() + projectedMonths * MONTH) : null;
  return {
    monthlyNeeded,
    monthlyActual,
    projectedAt,
    onTrack: goal.deadline ? projectedAt !== null && projectedAt <= goal.deadline : null,
  };
}
