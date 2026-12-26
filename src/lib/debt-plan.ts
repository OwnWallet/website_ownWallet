import { fromCents, toCents } from "@/lib/money";

export interface PlanDebt {
  id: string;
  person: string;
  /** Gốc còn lại */
  balance: number;
  /** Lãi %/năm trên dư nợ giảm dần */
  annualRate: number;
  /** Khoản phải trả tối thiểu mỗi tháng */
  minimum: number;
}
/** SNOWBALL: khoản nhỏ nhất trước. AVALANCHE: khoản lãi cao nhất trước. */
export type PlanStrategy = "SNOWBALL" | "AVALANCHE";
export interface DebtPlan {
  months: number;
  totalInterest: number;
  /** Thứ tự trả xong, month = 1 là tháng đầu tiên */
  payoffs: { id: string; person: string; month: number }[];
}

const MAX_MONTHS = 600;

/** Tháng nào cũng trả đúng `budget`: đủ mức tối thiểu của từng khoản, phần dư dồn vào khoản ưu tiên. null khi không bao giờ hết nợ. */
export function planPayoff(debts: PlanDebt[], budget: number, strategy: PlanStrategy): DebtPlan | null {
  const open = debts
    .map((d) => ({ ...d, cents: toCents(d.balance), min: toCents(d.minimum) }))
    .filter((d) => d.cents > 0)
    .sort((a, b) =>
      strategy === "SNOWBALL" ? a.cents - b.cents || b.annualRate - a.annualRate : b.annualRate - a.annualRate || a.cents - b.cents
    );
  const payoffs: DebtPlan["payoffs"] = [];
  let interest = 0;
  for (let month = 1; open.length > 0; month++) {
    if (month > MAX_MONTHS) return null;
    let left = toCents(budget);
    for (const d of open) {
      const charge = Math.round((d.cents * d.annualRate) / 1200);
      interest += charge;
      d.cents += charge;
    }
    if (left < open.reduce((s, d) => s + Math.min(d.min, d.cents), 0)) return null;
    for (const d of open) {
      const pay = Math.min(d.min, d.cents);
      d.cents -= pay;
      left -= pay;
    }
    for (const d of open) {
      const pay = Math.min(left, d.cents);
      d.cents -= pay;
      left -= pay;
    }
    for (let i = 0; i < open.length; ) {
      if (open[i].cents > 0) i++;
      else {
        const [done] = open.splice(i, 1);
        payoffs.push({ id: done.id, person: done.person, month });
      }
    }
  }
  return { months: payoffs.at(-1)?.month ?? 0, totalInterest: fromCents(interest), payoffs };
}
