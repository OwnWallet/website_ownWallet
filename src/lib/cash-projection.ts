/**
 * Lịch dòng tiền và dự báo số dư — logic thuần (không DB, không React). Ngày theo giờ Việt Nam.
 */
import { addMoney, subMoney } from "@/lib/money";
import {
  findDuplicateSubscription,
  getOccurrencesInRange,
  isBillable,
  toVndAmount,
  type ForecastCashFlowSource,
  type ForecastDebt,
  type SubscriptionLike,
} from "@/lib/subscriptions";
import { calculateDebtAmortization, parseDebtMetadata } from "@/lib/debt-schedule";
import { depositInterest, daysBetween, type OnMaturity } from "@/lib/term-deposit";
import { toVNDateInputValue } from "@/lib/utils";

export type CashEventKind = "INCOME" | "BILL" | "SUBSCRIPTION" | "CARD" | "INSTALLMENT" | "DEBT" | "DEPOSIT";

export interface CashEvent {
  /** YYYY-MM-DD */
  day: string;
  name: string;
  /** Dương = tiền vào, âm = tiền ra */
  amount: number;
  kind: CashEventKind;
}

export interface CashEventInput {
  now: Date;
  days: number;
  usdToVndRate: number;
  sources: ForecastCashFlowSource[];
  subscriptions: SubscriptionLike[];
  debts: ForecastDebt[];
  cards: { name: string; dueDate: Date | null; remainingDue: number; dueDay: number | null; installments: { name: string; monthly: number; remaining: number }[] }[];
  deposits: { name: string; principal: number; annualRate: number; openedAt: Date; maturityAt: Date; onMaturity: OnMaturity }[];
}

const DAY = 86_400_000;
const startOfVnDay = (d: Date) => new Date(`${toVNDateInputValue(d)}T00:00:00+07:00`);

export function buildCashEvents(input: CashEventInput): CashEvent[] {
  const from = startOfVnDay(input.now);
  const to = new Date(from.getTime() + input.days * DAY);
  const out: CashEvent[] = [];
  const push = (at: Date, name: string, amount: number, kind: CashEventKind) => {
    if (amount === 0 || at >= to) return;
    out.push({ day: toVNDateInputValue(at < from ? from : at), name, amount, kind });
  };

  for (const s of input.sources) {
    if (!s.isActive || (s.isBill && findDuplicateSubscription(s, input.subscriptions, input.usdToVndRate))) continue;
    const first = new Date(s.nextExpectedDate);
    // Hóa đơn quá hạn vẫn phải trả → tính vào hôm nay; thu nhập quá hạn chưa chắc về nên không tính
    if (s.isBill && first < from) push(first, s.name, -s.amount, "BILL");
    for (const d of getOccurrencesInRange(first, s.frequency, s.dayOfMonth, from, to)) {
      push(d, s.name, s.isBill ? -s.amount : s.amount, s.isBill ? "BILL" : "INCOME");
    }
  }

  for (const s of input.subscriptions) {
    if (!isBillable(s)) continue;
    const vnd = toVndAmount(s, input.usdToVndRate);
    const first = new Date(s.nextBillingDate);
    if (first < from) push(first, s.name, -vnd, "SUBSCRIPTION");
    for (const d of getOccurrencesInRange(first, s.billingCycle, s.billingDay, from, to)) push(d, s.name, -vnd, "SUBSCRIPTION");
  }

  for (const c of input.cards) {
    if (c.dueDate && c.remainingDue > 0) push(c.dueDate, `Sao kê thẻ ${c.name}`, -c.remainingDue, "CARD");
    // Kỳ trả góp đã chốt nằm trong sao kê ở trên; các kỳ sau rơi vào ngày đến hạn của từng tháng tiếp theo
    const anchor = c.dueDate ?? from;
    for (const inst of c.installments) {
      const dates = getOccurrencesInRange(anchor, "MONTHLY", c.dueDay, new Date(Math.max(anchor.getTime() + DAY, from.getTime())), to);
      let left = inst.remaining;
      for (const d of dates) {
        if (left <= 0) break;
        const pay = Math.min(left, inst.monthly);
        push(d, `Trả góp ${inst.name}`, -pay, "INSTALLMENT");
        left = subMoney(left, pay);
      }
    }
  }

  for (const d of input.debts) {
    const remaining = Math.max(0, subMoney(d.amount, d.paidAmount));
    if (d.status === "PAID" || remaining <= 0) continue;
    const sign = d.direction === "OWED" ? 1 : -1;
    const { schedule } = parseDebtMetadata(d.note);
    if (d.direction === "OWE" && schedule?.isMonthly && schedule.months && schedule.months > 0) {
      const amort = calculateDebtAmortization(
        d.amount, schedule.hasInterest ? schedule.rate ?? 0 : 0, schedule.rateType ?? "year", schedule.months,
        schedule.method ?? "annuity", schedule.startDate ?? null, d.paidAmount
      );
      const base = schedule.startDate ? new Date(schedule.startDate) : input.now;
      for (const row of amort.rows) {
        if (row.isPaid) continue;
        const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + row.month + 1, 0)).getUTCDate();
        push(new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + row.month, Math.min(base.getUTCDate(), last))), `Trả nợ ${d.person}`, -row.payment, "DEBT");
      }
      continue;
    }
    if (!d.dueDate) continue;
    const due = new Date(d.dueDate);
    // Khoản phải thu quá hạn chưa chắc thu được nên không tính vào dự báo
    if (sign > 0 && due < from) continue;
    push(due, sign > 0 ? `Thu nợ ${d.person}` : `Trả nợ ${d.person}`, sign * remaining, "DEBT");
  }

  for (const dep of input.deposits) {
    if (dep.onMaturity === "ROLL_ALL") continue;
    const interest = depositInterest(dep.principal, dep.annualRate, daysBetween(dep.openedAt, dep.maturityAt));
    push(dep.maturityAt, `Đáo hạn sổ ${dep.name}`, dep.onMaturity === "CLOSE" ? addMoney(dep.principal, interest) : interest, "DEPOSIT");
  }

  return out.sort((a, b) => a.day.localeCompare(b.day) || b.amount - a.amount);
}

export interface ProjectionPoint {
  day: string;
  balance: number;
}
export interface Projection {
  points: ProjectionPoint[];
  end: number;
  lowest: ProjectionPoint;
  /** Ngày đầu tiên số dư âm */
  crunchDay: string | null;
}

/** Số dư từng ngày = số dư hiện tại + các khoản đã biết − chi tiêu sinh hoạt ước tính chia đều mỗi ngày */
export function projectBalance(start: number, events: CashEvent[], dailySpending: number, now: Date, days: number): Projection {
  const byDay = new Map<string, number>();
  for (const e of events) byDay.set(e.day, addMoney(byDay.get(e.day) ?? 0, e.amount));
  const from = startOfVnDay(now).getTime();
  const points: ProjectionPoint[] = [];
  let balance = start;
  for (let i = 0; i <= days; i++) {
    const day = toVNDateInputValue(new Date(from + i * DAY));
    balance = subMoney(addMoney(balance, byDay.get(day) ?? 0), i === 0 ? 0 : dailySpending);
    points.push({ day, balance: Math.round(balance) });
  }
  return {
    points,
    end: points[points.length - 1].balance,
    lowest: points.reduce((min, p) => (p.balance < min.balance ? p : min), points[0]),
    crunchDay: points.find((p) => p.balance < 0)?.day ?? null,
  };
}
