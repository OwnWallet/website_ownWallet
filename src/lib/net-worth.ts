import { subMoney, sumMoney } from "@/lib/money";

export interface NetWorthParts {
  cash: number;
  goals: number;
  deposits: number;
  investments: number;
  receivables: number;
  cardDebt: number;
  payables: number;
}
export interface NetWorth extends NetWorthParts {
  total: number;
}

/** Tiền trong ví + mục tiêu + tiền gửi + đầu tư + phải thu − dư nợ thẻ − phải trả */
export function withTotal(p: NetWorthParts): NetWorth {
  return {
    ...p,
    total: subMoney(sumMoney([p.cash, p.goals, p.deposits, p.investments, p.receivables]), sumMoney([p.cardDebt, p.payables])),
  };
}
