import { fromCents, subMoney, sumMoney, toCents } from "@/lib/money";

export interface SplitPerson {
  name: string;
  paid: number;
  /** Tỷ lệ phần phải chịu; chia đều thì ai cũng bằng 1 */
  weight: number;
}
export interface GroupSplit {
  total: number;
  shares: number[];
  /** Ai chuyển cho ai (chỉ số trong danh sách) để cả nhóm hết nợ nhau */
  transfers: { from: number; to: number; amount: number }[];
}

export function splitGroup(people: SplitPerson[]): GroupSplit {
  const total = sumMoney(people.map((p) => p.paid));
  const weights = people.reduce((s, p) => s + p.weight, 0);
  // Làm tròn theo tổng dồn đến đồng nên các phần luôn cộng lại đúng bằng tổng
  let weight = 0;
  let given = 0;
  const shares = people.map((p, i) => {
    weight += p.weight;
    const upTo = i === people.length - 1 ? total : weights > 0 ? Math.round((total * weight) / weights) : 0;
    const share = subMoney(upTo, given);
    given = upTo;
    return share;
  });

  const left = people.map((p, i) => toCents(subMoney(p.paid, shares[i])));
  const transfers: GroupSplit["transfers"] = [];
  for (;;) {
    const to = left.indexOf(Math.max(...left));
    const from = left.indexOf(Math.min(...left));
    const amount = Math.min(left[to], -left[from]);
    if (!(amount > 0)) break;
    left[to] -= amount;
    left[from] += amount;
    transfers.push({ from, to, amount: fromCents(amount) });
  }
  return { total, shares, transfers };
}
