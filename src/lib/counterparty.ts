import { fromCents, subMoney, sumMoney, toCents } from "@/lib/money";

/** Cùng một người dù viết hoa khác nhau */
export const personKey = (name: string) => name.trim().toLowerCase();

export interface OpenDebt {
  id: string;
  person: string;
  direction: "OWE" | "OWED";
  amount: number | string;
  paidAmount: number | string | null;
}
export const remaining = (d: Pick<OpenDebt, "amount" | "paidAmount">) => Math.max(0, subMoney(d.amount, d.paidAmount ?? 0));

export interface PersonBalance {
  key: string;
  person: string;
  owe: number;
  owed: number;
  /** Dương: người đó còn nợ bạn */
  net: number;
}

/** Số dư từng người, tính trên các khoản chưa trả xong */
export function balancesByPerson(debts: OpenDebt[]): PersonBalance[] {
  const groups = new Map<string, OpenDebt[]>();
  for (const d of debts) groups.set(personKey(d.person), [...(groups.get(personKey(d.person)) ?? []), d]);
  return [...groups]
    .map(([key, list]) => {
      const owe = sumMoney(list.filter((d) => d.direction === "OWE").map(remaining));
      const owed = sumMoney(list.filter((d) => d.direction === "OWED").map(remaining));
      return { key, person: list[0].person.trim(), owe, owed, net: subMoney(owed, owe) };
    })
    .filter((b) => b.owe > 0 || b.owed > 0)
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));
}

/** Cấn trừ hai chiều: mỗi khoản nợ được giảm bao nhiêu. Danh sách đưa vào theo thứ tự ưu tiên trả trước. */
export function offsetDebts(debts: OpenDebt[]): { amount: number; parts: { id: string; amount: number }[] } {
  const side = (dir: "OWE" | "OWED") => debts.filter((d) => d.direction === dir);
  const total = (dir: "OWE" | "OWED") => toCents(sumMoney(side(dir).map(remaining)));
  const cents = Math.min(total("OWE"), total("OWED"));
  const parts = (["OWE", "OWED"] as const).flatMap((dir) => {
    let left = cents;
    return side(dir).flatMap((d) => {
      const pay = Math.min(left, toCents(remaining(d)));
      left -= pay;
      return pay > 0 ? [{ id: d.id, amount: fromCents(pay) }] : [];
    });
  });
  return { amount: fromCents(cents), parts };
}
