/** Tìm khoản chi bất thường: nghi trùng, lớn khác thường, danh mục tăng vọt. Logic thuần, không DB. */
export interface AnomalyTx {
  id: string;
  amount: number;
  note: string;
  categoryId: string;
  walletId: string | null;
  /** YYYY-MM-DD giờ Việt Nam */
  day: string;
}
export type Anomaly =
  | { kind: "DUPLICATE"; id: string; tx: AnomalyTx }
  | { kind: "OUTLIER"; id: string; tx: AnomalyTx; typical: number }
  | { kind: "SPIKE"; id: string; categoryId: string; spent: number; average: number };

const RECENT_DAYS = 14;
const MIN_DUPLICATE = 20_000;
const MIN_OUTLIER = 500_000;
const MIN_SAMPLES = 8;

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** `txs`: chi tiêu thật từ đầu tháng thứ ba trước tháng này tới hôm nay */
export function findAnomalies(txs: AnomalyTx[], today: string): Anomaly[] {
  const out: Anomaly[] = [];
  const since = new Date(Date.parse(today) - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  const recent = txs.filter((t) => t.day >= since && t.day <= today);

  const seen = new Set<string>();
  for (const t of recent) {
    const note = t.note.trim().toLowerCase().replace(/\s+/g, " ");
    if (!note || t.amount < MIN_DUPLICATE) continue;
    const key = [t.day, t.amount, t.walletId, note].join("|");
    if (seen.has(key)) out.push({ kind: "DUPLICATE", id: t.id, tx: t });
    seen.add(key);
  }

  const byCategory = new Map<string, AnomalyTx[]>();
  for (const t of txs) byCategory.set(t.categoryId, [...(byCategory.get(t.categoryId) ?? []), t]);
  const thisMonth = today.slice(0, 7);
  for (const [categoryId, list] of byCategory) {
    for (const t of list) {
      if (t.day < since || t.day > today || t.amount < MIN_OUTLIER) continue;
      const others = list.filter((o) => o.id !== t.id).map((o) => o.amount);
      if (others.length < MIN_SAMPLES) continue;
      const typical = median(others);
      if (t.amount >= typical * 5) out.push({ kind: "OUTLIER", id: t.id, tx: t, typical });
    }
    const past = new Map<string, number>();
    let spent = 0;
    for (const t of list) {
      const month = t.day.slice(0, 7);
      if (month === thisMonth) spent += t.amount;
      else past.set(month, (past.get(month) ?? 0) + t.amount);
    }
    // Cần ít nhất 2 tháng cũ có chi mới gọi là thói quen
    if (past.size < 2) continue;
    const average = Math.round([...past.values()].reduce((a, b) => a + b, 0) / past.size);
    if (spent >= average * 2 && spent - average >= MIN_OUTLIER) out.push({ kind: "SPIKE", id: categoryId, categoryId, spent, average });
  }
  return out;
}
