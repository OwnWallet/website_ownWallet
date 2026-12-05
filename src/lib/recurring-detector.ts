/**
 * Phát hiện giao dịch lặp lại định kỳ từ lịch sử (pure logic, không AI, không ghi DB).
 *
 * Nhóm giao dịch theo (loại thu/chi, từ khóa người bán), đo khoảng cách giữa các lần,
 * nhận diện chu kỳ tuần / 2 tuần / tháng / quý nếu đủ đều, rồi dự đoán lần tiếp theo.
 */
import { extractMerchantKey, normalizeText } from "@/lib/category-rules";

export type RecurringFrequency = "WEEKLY" | "BIWEEKLY" | "MONTHLY" | "QUARTERLY";

export interface RecurringTxInput {
  id: string;
  note: string | null | undefined;
  type: string;
  amount: number;
  date: Date;
  categoryId: string | null | undefined;
  walletId: string | null | undefined;
}

export interface RecurringPattern {
  key: string;
  label: string;
  type: "INCOME" | "EXPENSE";
  frequency: RecurringFrequency;
  intervalDays: number;
  typicalAmount: number;
  minAmount: number;
  maxAmount: number;
  /** Số tiền dao động > 20% (VD hóa đơn điện) */
  amountVaries: boolean;
  occurrences: number;
  lastDate: Date;
  nextExpectedDate: Date;
  /** Ngày trong tháng (giờ VN) — với chu kỳ tháng / quý */
  dayOfMonth: number | null;
  categoryId: string | null;
  walletId: string | null;
  sampleNote: string;
  confidence: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const FREQUENCIES: { frequency: RecurringFrequency; min: number; max: number; tolerance: number; maxSpread: number }[] = [
  { frequency: "WEEKLY", min: 6, max: 8, tolerance: 2, maxSpread: 0.5 },
  { frequency: "BIWEEKLY", min: 13, max: 16, tolerance: 3, maxSpread: 0.5 },
  { frequency: "MONTHLY", min: 26, max: 35, tolerance: 6, maxSpread: 1.0 },
  { frequency: "QUARTERLY", min: 84, max: 98, tolerance: 12, maxSpread: 1.0 },
];

const MIN_OCCURRENCES = 3;
const MIN_REGULARITY = 0.7;

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function mode<T>(values: T[]): T | null {
  const counts = new Map<T, number>();
  let best: T | null = null;
  let bestCount = 0;
  for (const v of values) {
    const c = (counts.get(v) ?? 0) + 1;
    counts.set(v, c);
    if (c > bestCount) {
      best = v;
      bestCount = c;
    }
  }
  return best;
}

/** Ngày (giờ VN) dạng số nguyên để so sánh theo ngày */
function vnDayNumber(d: Date): number {
  return Math.floor((d.getTime() + VN_OFFSET_MS) / DAY_MS);
}

function vnDayOfMonth(d: Date): number {
  return new Date(d.getTime() + VN_OFFSET_MS).getUTCDate();
}

/** Cộng n tháng, giữ ngày dayOfMonth (giờ VN), kẹp về ngày cuối tháng nếu cần; trả 00:00 giờ VN */
export function addMonthsVN(from: Date, months: number, dayOfMonth: number): Date {
  const vn = new Date(from.getTime() + VN_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = vn.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const day = Math.min(dayOfMonth, lastDay);
  return new Date(Date.UTC(y, m, day) - VN_OFFSET_MS);
}

function prettifyKey(key: string): string {
  return key
    .toLowerCase()
    .split(" ")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function detectRecurring(transactions: RecurringTxInput[], now: Date = new Date()): RecurringPattern[] {
  const groups = new Map<string, RecurringTxInput[]>();
  for (const tx of transactions) {
    if (tx.type !== "INCOME" && tx.type !== "EXPENSE") continue;
    const note = (tx.note ?? "").trim();
    if (!note || note.startsWith("[TRANSFER]") || !(tx.amount > 0)) continue;
    const merchant = extractMerchantKey(note);
    if (!merchant) continue;
    const key = `${tx.type}|${merchant}`;
    const list = groups.get(key);
    if (list) list.push(tx);
    else groups.set(key, [tx]);
  }

  const patterns: RecurringPattern[] = [];
  const today = vnDayNumber(now);

  for (const [key, list] of groups) {
    // Gộp các giao dịch cùng ngày thành 1 lần (VD trả 2 lần trong ngày)
    const byDay = new Map<number, RecurringTxInput[]>();
    for (const tx of list) {
      const d = vnDayNumber(tx.date);
      const arr = byDay.get(d);
      if (arr) arr.push(tx);
      else byDay.set(d, [tx]);
    }
    const days = [...byDay.keys()].sort((a, b) => a - b);
    if (days.length < MIN_OCCURRENCES) continue;

    const intervals = days.slice(1).map((d, i) => d - days[i]);
    const intervalDays = median(intervals);
    const freq = FREQUENCIES.find((f) => intervalDays >= f.min && intervalDays <= f.max);
    if (!freq) continue;

    const regular = intervals.filter((iv) => Math.abs(iv - intervalDays) <= freq.tolerance).length;
    const regularity = regular / intervals.length;
    if (regularity < MIN_REGULARITY) continue;

    const amounts = days.map((d) => byDay.get(d)!.reduce((sum, t) => sum + t.amount, 0));
    const typicalAmount = median(amounts);
    const minAmount = Math.min(...amounts);
    const maxAmount = Math.max(...amounts);
    const spread = typicalAmount > 0 ? (maxAmount - minAmount) / typicalAmount : Infinity;
    if (spread > freq.maxSpread) continue;

    // Còn hoạt động: lần cuối không quá 1.5 chu kỳ (+ dung sai) trước hôm nay
    const lastDay = days[days.length - 1];
    if (today - lastDay > intervalDays * 1.5 + freq.tolerance) continue;

    const all = days.flatMap((d) => byDay.get(d)!);
    const lastTx = byDay.get(lastDay)!.at(-1)!;
    const monthsStep = freq.frequency === "MONTHLY" ? 1 : freq.frequency === "QUARTERLY" ? 3 : 0;
    const dayOfMonth = monthsStep ? mode(all.map((t) => vnDayOfMonth(t.date))) : null;
    const nextExpectedDate = monthsStep
      ? addMonthsVN(lastTx.date, monthsStep, dayOfMonth ?? vnDayOfMonth(lastTx.date))
      : new Date(lastTx.date.getTime() + Math.round(intervalDays) * DAY_MS);

    const occurrenceFactor = Math.min(1, days.length / 6);
    const confidence = Math.round(regularity * (spread > 0.2 ? 0.85 : 1) * (0.7 + 0.3 * occurrenceFactor) * 100) / 100;

    const [type, merchant] = key.split("|") as ["INCOME" | "EXPENSE", string];
    patterns.push({
      key,
      label: prettifyKey(merchant),
      type,
      frequency: freq.frequency,
      intervalDays: Math.round(intervalDays),
      typicalAmount: Math.round(typicalAmount),
      minAmount: Math.round(minAmount),
      maxAmount: Math.round(maxAmount),
      amountVaries: spread > 0.2,
      occurrences: days.length,
      lastDate: lastTx.date,
      nextExpectedDate,
      dayOfMonth,
      categoryId: mode(all.map((t) => t.categoryId ?? null)),
      walletId: mode(all.map((t) => t.walletId ?? null)),
      sampleNote: (lastTx.note ?? "").trim(),
      confidence,
    });
  }

  return patterns.sort((a, b) => a.nextExpectedDate.getTime() - b.nextExpectedDate.getTime());
}

/** Các khoản sắp đến hạn trong `withinDays` ngày tới (kể cả đã quá hạn tối đa `overdueDays` ngày) */
export function upcomingRecurring(
  patterns: RecurringPattern[],
  now: Date = new Date(),
  withinDays = 7,
  overdueDays = 3
): RecurringPattern[] {
  const today = vnDayNumber(now);
  return patterns.filter((p) => {
    const d = vnDayNumber(p.nextExpectedDate) - today;
    return d >= -overdueDays && d <= withinDays;
  });
}

/** Số ngày (giờ VN) từ hôm nay tới ngày dự kiến (âm = đã quá) */
export function daysUntil(date: Date, now: Date = new Date()): number {
  return vnDayNumber(date) - vnDayNumber(now);
}

export interface TrackedSourceLike {
  name: string;
  amount: number | string;
  categoryId?: string | null;
  isActive?: boolean;
  isBill?: boolean;
}

/**
 * Khoản định kỳ đã được theo dõi bằng một nguồn dòng tiền (CashFlowSource) chưa?
 * Khớp khi tên nguồn chứa từ khóa người bán, hoặc cùng danh mục & số tiền lệch ≤ 15%.
 */
export function isPatternTracked(pattern: RecurringPattern, sources: TrackedSourceLike[]): boolean {
  const merchant = pattern.key.split("|")[1] ?? "";
  return sources.some((s) => {
    if (s.isActive === false) return false;
    if (typeof s.isBill === "boolean" && s.isBill !== (pattern.type === "EXPENSE")) return false;
    if (merchant && ` ${normalizeText(s.name)} `.includes(` ${merchant} `)) return true;
    const amount = Number(s.amount);
    return (
      Boolean(pattern.categoryId) &&
      s.categoryId === pattern.categoryId &&
      amount > 0 &&
      Math.abs(amount - pattern.typicalAmount) / pattern.typicalAmount <= 0.15
    );
  });
}

export const FREQUENCY_LABEL: Record<RecurringFrequency, string> = {
  WEEKLY: "Hàng tuần",
  BIWEEKLY: "2 tuần/lần",
  MONTHLY: "Hàng tháng",
  QUARTERLY: "Hàng quý",
};
