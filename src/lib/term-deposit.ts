import { fromCents, toCents } from "@/lib/money";

export const ON_MATURITY = ["CLOSE", "ROLL_PRINCIPAL", "ROLL_ALL"] as const;
export type OnMaturity = (typeof ON_MATURITY)[number];
export const ON_MATURITY_LABEL: Record<OnMaturity, string> = {
  CLOSE: "Tất toán về ví",
  ROLL_PRINCIPAL: "Tái tục gốc, lãi về ví",
  ROLL_ALL: "Tái tục cả gốc và lãi",
};

const DAY = 86_400_000;
const VN = 7 * 3_600_000;

/** Ngày đáo hạn: cùng ngày của tháng thứ n (giờ VN), tháng thiếu ngày thì lấy ngày cuối tháng */
export function maturityDate(openedAt: Date, termMonths: number): Date {
  const vn = new Date(openedAt.getTime() + VN);
  const last = new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() + termMonths + 1, 0)).getUTCDate();
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth() + termMonths, Math.min(vn.getUTCDate(), last)) - VN);
}

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() + VN) / DAY) - Math.floor((from.getTime() + VN) / DAY);
}

/** Lãi đơn theo số ngày thực gửi / 365, làm tròn đến đồng */
export function depositInterest(principal: number, annualRate: number, days: number): number {
  return Math.round(fromCents(toCents(principal)) * (annualRate / 100) * (Math.max(0, days) / 365));
}
