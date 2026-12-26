import { getVNDateParts } from "@/lib/utils";

/** Query với tháng lùi / tới một bước (xem cả năm thì đổi năm); giữ các tham số khác, bỏ số trang */
export function shiftMonthQuery(search: string, step: 1 | -1, now = new Date()): string {
  const params = new URLSearchParams(search);
  const today = getVNDateParts(now);
  const year = Number(params.get("year")) || today.year;
  const rawMonth = params.get("month");
  params.delete("page");
  if (rawMonth?.toUpperCase() === "ALL") {
    params.set("year", String(year + step));
    return params.toString();
  }
  const month = Number(rawMonth) || today.month;
  const index = year * 12 + (month - 1) + step;
  params.set("month", String((index % 12) + 1));
  params.set("year", String(Math.floor(index / 12)));
  return params.toString();
}
