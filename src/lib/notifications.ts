export type NoticeLevel = "danger" | "warning" | "info";

export interface Notice {
  id: string;
  level: NoticeLevel;
  title: string;
  detail: string;
  href: string;
}

export interface NoticeInput {
  budgets: { id: string; name: string; percent: number; spent: number; limit: number }[];
  cards: { id: string; name: string; daysUntilDue: number; remainingDue: number }[];
  debts: { id: string; person: string; direction: "OWE" | "OWED"; remaining: number; daysUntilDue: number }[];
  subscriptions: { id: string; name: string; daysUntilDue: number; isTrial: boolean }[];
  sources: { id: string; name: string; amount: number; daysUntilDue: number }[];
  deposits?: { id: string; name: string; daysUntilDue: number }[];
}

const DEBT_DAYS = 7;
const SOURCE_DAYS = 3;
const DEPOSIT_DAYS = 7;
const ORDER: Record<NoticeLevel, number> = { danger: 0, warning: 1, info: 2 };

export function dueText(days: number): string {
  if (days < 0) return `quá hạn ${-days} ngày`;
  if (days === 0) return "hôm nay";
  if (days === 1) return "ngày mai";
  return `còn ${days} ngày`;
}

/** Gom mọi việc cần chú ý thành một danh sách, việc gấp đứng trước */
export function buildNotices(input: NoticeInput, money: (n: number) => string): Notice[] {
  const out: Notice[] = [];
  for (const c of input.cards) {
    out.push({
      id: `card-${c.id}`,
      level: c.daysUntilDue < 0 ? "danger" : "warning",
      title: `Thanh toán thẻ ${c.name}`,
      detail: `${dueText(c.daysUntilDue)} · còn phải trả ${money(c.remainingDue)}`,
      href: "/wallets",
    });
  }
  for (const b of input.budgets) {
    if (b.percent < 80) continue;
    const over = b.percent >= 100;
    out.push({
      id: `budget-${b.id}`,
      level: over ? "danger" : "warning",
      title: over ? `Vượt ngân sách ${b.name}` : `Ngân sách ${b.name} sắp hết`,
      detail: `Đã chi ${money(b.spent)} / ${money(b.limit)}`,
      href: "/budget",
    });
  }
  for (const d of input.debts) {
    if (d.remaining <= 0 || d.daysUntilDue > DEBT_DAYS) continue;
    out.push({
      id: `debt-${d.id}`,
      level: d.daysUntilDue < 0 ? "danger" : "warning",
      title: d.direction === "OWE" ? `Trả nợ ${d.person}` : `Thu nợ ${d.person}`,
      detail: `${dueText(d.daysUntilDue)} · còn ${money(d.remaining)}`,
      href: "/debts",
    });
  }
  for (const s of input.subscriptions) {
    out.push({
      id: `sub-${s.id}`,
      level: s.daysUntilDue < 0 ? "danger" : s.isTrial ? "warning" : "info",
      title: s.isTrial ? `Dùng thử ${s.name} sắp tính phí` : `Gia hạn ${s.name}`,
      detail: dueText(s.daysUntilDue),
      href: "/income?tab=costs",
    });
  }
  for (const s of input.sources) {
    if (s.daysUntilDue > SOURCE_DAYS) continue;
    out.push({
      id: `source-${s.id}`,
      level: "info",
      title: `Khoản định kỳ ${s.name}`,
      detail: `${dueText(s.daysUntilDue)} · ${money(s.amount)}`,
      href: "/income",
    });
  }
  for (const d of input.deposits ?? []) {
    if (d.daysUntilDue > DEPOSIT_DAYS) continue;
    out.push({
      id: `deposit-${d.id}`,
      level: d.daysUntilDue <= 0 ? "warning" : "info",
      title: `Sổ tiết kiệm ${d.name} đến hạn`,
      detail: d.daysUntilDue <= 0 ? `${dueText(d.daysUntilDue)} · vào tất toán hoặc tái tục` : dueText(d.daysUntilDue),
      href: "/goals",
    });
  }
  return out.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
