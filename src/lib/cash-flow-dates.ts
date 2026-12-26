/**
 * Tính kỳ thu/chi định kỳ tiếp theo theo NGÀY VIỆT NAM (UTC+7), độc lập múi giờ của server.
 * (Trước đây dùng getDate()/setFullYear() theo giờ server — trên server UTC, mốc 00:00 giờ VN
 * rơi vào ngày hôm trước nên "ngày 1 hằng tháng" bị lệch thành ngày cuối tháng trước / ngày 2.)
 */
export type CashFlowFrequencyValue = "MONTHLY" | "BIWEEKLY" | "WEEKLY" | "QUARTERLY" | "YEARLY" | "ONE_TIME";

const PERIODS_PER_YEAR: Record<CashFlowFrequencyValue, number> = {
  WEEKLY: 52,
  BIWEEKLY: 26,
  MONTHLY: 12,
  QUARTERLY: 4,
  YEARLY: 1,
  ONE_TIME: 0, // khoản một lần không lặp lại → không quy đổi thành số tiền hằng tháng
};

/** Quy đổi một khoản định kỳ ra số tiền bình quân mỗi tháng */
export function toMonthlyAmount(amount: number, frequency: CashFlowFrequencyValue): number {
  return (amount * (PERIODS_PER_YEAR[frequency] ?? 12)) / 12;
}

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function addMonthsKeepDay(vn: Date, months: number, targetDay: number): Date {
  const total = vn.getUTCMonth() + months;
  const year = vn.getUTCFullYear() + Math.floor(total / 12);
  const month = ((total % 12) + 12) % 12;
  const maxDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const out = new Date(vn.getTime());
  out.setUTCFullYear(year, month, Math.min(targetDay, maxDays));
  return out;
}

export function computeNextDate(
  currentDate: Date,
  frequency: CashFlowFrequencyValue,
  dayOfMonth?: number | null
): { nextDate: Date; isCompleted: boolean } {
  if (frequency === "ONE_TIME") {
    return { nextDate: new Date(currentDate), isCompleted: true };
  }

  // Làm việc trên "giờ đồng hồ VN" bằng các hàm UTC rồi đổi ngược lại
  const vn = new Date(currentDate.getTime() + VN_OFFSET_MS);
  const validDay = dayOfMonth && dayOfMonth >= 1 && dayOfMonth <= 31 ? dayOfMonth : vn.getUTCDate();
  let next: Date;

  switch (frequency) {
    case "WEEKLY":
      next = new Date(vn.getTime() + 7 * 24 * 60 * 60 * 1000);
      break;
    case "BIWEEKLY":
      next = new Date(vn.getTime() + 14 * 24 * 60 * 60 * 1000);
      break;
    case "MONTHLY":
      next = addMonthsKeepDay(vn, 1, validDay);
      break;
    case "QUARTERLY":
      next = addMonthsKeepDay(vn, 3, validDay);
      break;
    case "YEARLY":
      next = addMonthsKeepDay(vn, 12, vn.getUTCDate());
      break;
    default:
      next = vn;
  }

  return { nextDate: new Date(next.getTime() - VN_OFFSET_MS), isCompleted: false };
}
