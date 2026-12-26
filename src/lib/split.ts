import { sumMoney, toCents } from "@/lib/money";

/** Kiểm tra các phần tách; trả về thông báo lỗi hoặc null */
export function validateSplit(total: number, amounts: number[]): string | null {
  if (amounts.length < 2) return "Cần ít nhất 2 phần";
  if (amounts.some((a) => !(a > 0))) return "Mỗi phần phải lớn hơn 0";
  if (toCents(sumMoney(amounts)) !== toCents(total)) return "Tổng các phần phải bằng số tiền gốc";
  return null;
}
