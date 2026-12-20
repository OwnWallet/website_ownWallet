/**
 * Gói đăng ký & Dự tính chi phí tháng sau — logic thuần (không DB, không React).
 *
 * Mọi mốc ngày tính theo NGÀY VIỆT NAM (UTC+7), độc lập múi giờ của server.
 * Tiền: VNĐ làm tròn đến đồng; USD quy đổi theo tỷ giá riêng của gói hoặc tỷ giá mặc định của người dùng.
 */
import { computeNextDate, type CashFlowFrequencyValue } from "@/lib/cash-flow-dates";
import { getInstallmentDueCount, getInstallmentSchedule } from "@/lib/credit-card";
import { calculateDebtAmortization, parseDebtMetadata } from "@/lib/debt-schedule";
import { toCents, fromCents } from "@/lib/money";

// ─── Kiểu dữ liệu & hằng số ─────────────────────────────────────────────────

export type SubscriptionCurrency = "VND" | "USD";
export type SubscriptionCycle = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";
export type SubscriptionStatus = "ACTIVE" | "TRIAL" | "PAUSED" | "CANCELLED";
export type SubscriptionGroup = "AI" | "CLOUD_DEV" | "ENTERTAINMENT" | "PRODUCTIVITY" | "UTILITY" | "OTHER";

export const SUBSCRIPTION_CURRENCIES = ["VND", "USD"] as const satisfies readonly SubscriptionCurrency[];
export const SUBSCRIPTION_CYCLES = ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"] as const satisfies readonly SubscriptionCycle[];
export const SUBSCRIPTION_STATUSES = ["ACTIVE", "TRIAL", "PAUSED", "CANCELLED"] as const satisfies readonly SubscriptionStatus[];
export const SUBSCRIPTION_GROUPS = [
  "AI",
  "CLOUD_DEV",
  "ENTERTAINMENT",
  "PRODUCTIVITY",
  "UTILITY",
  "OTHER",
] as const satisfies readonly SubscriptionGroup[];

/** Tỷ giá USD→VNĐ mặc định khi người dùng chưa đặt */
export const DEFAULT_USD_TO_VND = 25500;
export const MIN_USD_RATE = 1_000;
export const MAX_USD_RATE = 100_000;

export const SUBSCRIPTION_GROUP_META: Record<SubscriptionGroup, { label: string; color: string; chip: string }> = {
  AI: { label: "AI & LLM", color: "#7C3AED", chip: "border-violet-300 bg-violet-50 text-violet-800" },
  CLOUD_DEV: { label: "Cloud & Dev", color: "#2563EB", chip: "border-blue-300 bg-blue-50 text-blue-800" },
  ENTERTAINMENT: { label: "Giải trí", color: "#E11D48", chip: "border-rose-300 bg-rose-50 text-rose-800" },
  PRODUCTIVITY: { label: "Công việc & Học tập", color: "#0D9488", chip: "border-teal-300 bg-teal-50 text-teal-800" },
  UTILITY: { label: "Tiện ích & Hóa đơn", color: "#D97706", chip: "border-amber-300 bg-amber-50 text-amber-800" },
  OTHER: { label: "Khác", color: "#475569", chip: "border-slate-300 bg-slate-50 text-slate-800" },
};

export const SUBSCRIPTION_STATUS_META: Record<SubscriptionStatus, { label: string; chip: string }> = {
  ACTIVE: { label: "Đang dùng", chip: "border-emerald-300 bg-emerald-50 text-emerald-800" },
  TRIAL: { label: "Dùng thử", chip: "border-sky-300 bg-sky-50 text-sky-800" },
  PAUSED: { label: "Tạm dừng", chip: "border-slate-300 bg-slate-100 text-slate-700" },
  CANCELLED: { label: "Đã hủy", chip: "border-slate-300 bg-white text-slate-600" },
};

export const SUBSCRIPTION_CYCLE_LABEL: Record<SubscriptionCycle, string> = {
  WEEKLY: "tuần",
  MONTHLY: "tháng",
  QUARTERLY: "quý",
  YEARLY: "năm",
};

export interface SubscriptionPreset {
  key: string;
  name: string;
  provider: string;
  group: SubscriptionGroup;
  amount: number;
  currency: SubscriptionCurrency;
  cycle: SubscriptionCycle;
  cancelUrl?: string;
}

/** Mẫu chọn nhanh — giá niêm yết tham khảo, người dùng sửa lại theo gói thực tế */
export const SUBSCRIPTION_PRESETS: SubscriptionPreset[] = [
  { key: "chatgpt-plus", name: "ChatGPT Plus", provider: "OpenAI", group: "AI", amount: 20, currency: "USD", cycle: "MONTHLY", cancelUrl: "https://chatgpt.com/#settings/Subscription" },
  { key: "chatgpt-pro", name: "ChatGPT Pro", provider: "OpenAI", group: "AI", amount: 200, currency: "USD", cycle: "MONTHLY", cancelUrl: "https://chatgpt.com/#settings/Subscription" },
  { key: "claude-pro", name: "Claude Pro", provider: "Anthropic", group: "AI", amount: 20, currency: "USD", cycle: "MONTHLY", cancelUrl: "https://claude.ai/settings/billing" },
  { key: "claude-max", name: "Claude Max", provider: "Anthropic", group: "AI", amount: 100, currency: "USD", cycle: "MONTHLY", cancelUrl: "https://claude.ai/settings/billing" },
  { key: "cursor-pro", name: "Cursor Pro", provider: "Anysphere", group: "AI", amount: 20, currency: "USD", cycle: "MONTHLY" },
  { key: "copilot", name: "GitHub Copilot", provider: "GitHub", group: "AI", amount: 10, currency: "USD", cycle: "MONTHLY", cancelUrl: "https://github.com/settings/billing" },
  { key: "gemini-pro", name: "Google AI Pro", provider: "Google", group: "AI", amount: 19.99, currency: "USD", cycle: "MONTHLY" },
  { key: "perplexity-pro", name: "Perplexity Pro", provider: "Perplexity", group: "AI", amount: 20, currency: "USD", cycle: "MONTHLY" },
  { key: "midjourney", name: "Midjourney Basic", provider: "Midjourney", group: "AI", amount: 10, currency: "USD", cycle: "MONTHLY" },
  { key: "netflix", name: "Netflix", provider: "Netflix", group: "ENTERTAINMENT", amount: 260000, currency: "VND", cycle: "MONTHLY" },
  { key: "spotify", name: "Spotify Premium", provider: "Spotify", group: "ENTERTAINMENT", amount: 59000, currency: "VND", cycle: "MONTHLY" },
  { key: "youtube", name: "YouTube Premium", provider: "Google", group: "ENTERTAINMENT", amount: 79000, currency: "VND", cycle: "MONTHLY" },
  { key: "icloud", name: "iCloud+ 50GB", provider: "Apple", group: "UTILITY", amount: 19000, currency: "VND", cycle: "MONTHLY" },
  { key: "internet", name: "Internet / Wifi", provider: "", group: "UTILITY", amount: 250000, currency: "VND", cycle: "MONTHLY" },
  { key: "rent", name: "Tiền trọ", provider: "", group: "UTILITY", amount: 3000000, currency: "VND", cycle: "MONTHLY" },
];

export interface SubscriptionLike {
  id: string;
  name: string;
  provider?: string | null;
  serviceGroup: SubscriptionGroup;
  amount: number;
  currency: SubscriptionCurrency;
  exchangeRate?: number | null;
  billingCycle: SubscriptionCycle;
  billingDay?: number | null;
  nextBillingDate: Date | string;
  remindDaysBefore: number;
  autoRenew: boolean;
  status: SubscriptionStatus;
  categoryId?: string | null;
  walletId?: string | null;
  walletName?: string | null;
}

// ─── Ngày theo giờ Việt Nam ─────────────────────────────────────────────────

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const asDate = (d: Date | string) => (d instanceof Date ? d : new Date(d));

/** Số thứ tự ngày theo lịch VN (dùng để trừ ra số ngày) */
export function vnDayIndex(d: Date | string): number {
  return Math.floor((asDate(d).getTime() + VN_OFFSET_MS) / DAY_MS);
}

export function vnYearMonth(d: Date | string): { year: number; month: number; day: number } {
  const v = new Date(asDate(d).getTime() + VN_OFFSET_MS);
  return { year: v.getUTCFullYear(), month: v.getUTCMonth() + 1, day: v.getUTCDate() };
}

/** 00:00 giờ VN ngày 1 của tháng (month 1–12; tự xử lý tràn năm) */
export function vnMonthStart(year: number, month: number): Date {
  return new Date(Date.UTC(year, month - 1, 1) - VN_OFFSET_MS);
}

function addMonthsYM(year: number, month: number, delta: number) {
  const total = year * 12 + (month - 1) + delta;
  return { year: Math.floor(total / 12), month: (total % 12) + 1 };
}

export interface MonthInfo {
  year: number;
  month: number;
  label: string;
  start: Date;
  /** Mốc kết thúc (không bao gồm) = 00:00 ngày 1 tháng kế tiếp */
  end: Date;
}

export function getMonthInfo(year: number, month: number): MonthInfo {
  const next = addMonthsYM(year, month, 1);
  return {
    year,
    month,
    label: `Tháng ${month}/${year}`,
    start: vnMonthStart(year, month),
    end: vnMonthStart(next.year, next.month),
  };
}

/** Tháng kế tiếp (theo giờ VN) so với thời điểm now */
export function getNextMonthInfo(now: Date = new Date()): MonthInfo {
  const cur = vnYearMonth(now);
  const next = addMonthsYM(cur.year, cur.month, 1);
  return getMonthInfo(next.year, next.month);
}

// ─── Quy đổi tiền tệ ────────────────────────────────────────────────────────

/** Tỷ giá áp dụng cho gói: riêng của gói → mặc định của người dùng → hằng số */
export function getEffectiveExchangeRate(
  sub: Pick<SubscriptionLike, "currency" | "exchangeRate">,
  defaultUsdRate: number | null | undefined
): number {
  if (sub.currency !== "USD") return 1;
  if (sub.exchangeRate && sub.exchangeRate > 0) return sub.exchangeRate;
  if (defaultUsdRate && defaultUsdRate > 0) return defaultUsdRate;
  return DEFAULT_USD_TO_VND;
}

/** Giá 1 kỳ quy ra VNĐ (USD làm tròn đến đồng) */
export function toVndAmount(
  sub: Pick<SubscriptionLike, "amount" | "currency" | "exchangeRate">,
  defaultUsdRate: number | null | undefined
): number {
  if (sub.currency === "USD") {
    // Nhân trên đơn vị xu để 19.99 × 25500 không bị sai số dấu phẩy động
    return Math.round((toCents(sub.amount) * getEffectiveExchangeRate(sub, defaultUsdRate)) / 100);
  }
  return fromCents(toCents(sub.amount));
}

const CYCLE_PER_MONTH: Record<SubscriptionCycle, number> = {
  WEEKLY: 52 / 12,
  MONTHLY: 1,
  QUARTERLY: 1 / 3,
  YEARLY: 1 / 12,
};

/** Chi phí bình quân 1 tháng (VNĐ) — gói quý/năm chia đều, gói tuần × 52/12 */
export function toMonthlyEquivalentVnd(
  sub: Pick<SubscriptionLike, "amount" | "currency" | "exchangeRate" | "billingCycle">,
  defaultUsdRate: number | null | undefined
): number {
  return Math.round(toVndAmount(sub, defaultUsdRate) * CYCLE_PER_MONTH[sub.billingCycle]);
}

export function toYearlyEquivalentVnd(
  sub: Pick<SubscriptionLike, "amount" | "currency" | "exchangeRate" | "billingCycle">,
  defaultUsdRate: number | null | undefined
): number {
  return Math.round(toVndAmount(sub, defaultUsdRate) * CYCLE_PER_MONTH[sub.billingCycle] * 12);
}

// ─── Lịch thanh toán ────────────────────────────────────────────────────────

const MAX_SCHEDULE_STEPS = 800;

/**
 * Các ngày thanh toán rơi vào [start, end): bắt đầu từ firstDate, tiến theo chu kỳ.
 * Ngày quá khứ (gói quá hạn) được tiến dần tới kỳ hiện hành — không lặp vô hạn, không bỏ sót.
 */
export function getOccurrencesInRange(
  firstDate: Date | string,
  frequency: CashFlowFrequencyValue,
  dayOfMonth: number | null | undefined,
  start: Date,
  end: Date
): Date[] {
  let d = asDate(firstDate);
  if (isNaN(d.getTime())) return [];
  if (frequency === "ONE_TIME") return d >= start && d < end ? [d] : [];
  const out: Date[] = [];
  for (let i = 0; i < MAX_SCHEDULE_STEPS && d < end; i++) {
    if (d >= start) out.push(d);
    d = computeNextDate(d, frequency, dayOfMonth).nextDate;
  }
  return out;
}

export function getOccurrencesInMonth(
  nextBillingDate: Date | string,
  cycle: SubscriptionCycle,
  billingDay: number | null | undefined,
  year: number,
  month: number
): Date[] {
  const m = getMonthInfo(year, month);
  return getOccurrencesInRange(nextBillingDate, cycle, billingDay, m.start, m.end);
}

/** Kỳ thanh toán kế tiếp sau khi trả kỳ hiện tại */
export function advanceBillingDate(
  current: Date | string,
  cycle: SubscriptionCycle,
  billingDay: number | null | undefined
): Date {
  return computeNextDate(asDate(current), cycle, billingDay).nextDate;
}

// ─── Nhắc thời hạn trả ──────────────────────────────────────────────────────

export type SubscriptionUrgency =
  | "OVERDUE"
  | "DUE_TODAY"
  | "URGENT"
  | "UPCOMING_WEEK"
  | "UPCOMING_MONTH"
  | "LATER"
  | "INACTIVE";

/** Số ngày (theo lịch VN) từ hôm nay tới hạn trả; âm = đã quá hạn */
export function daysUntilBilling(nextBillingDate: Date | string, now: Date = new Date()): number {
  return vnDayIndex(nextBillingDate) - vnDayIndex(now);
}

/** Gói còn phát sinh phí: đang dùng, hoặc dùng thử sẽ tự gia hạn */
export function isBillable(sub: Pick<SubscriptionLike, "status" | "autoRenew">): boolean {
  return sub.status === "ACTIVE" || (sub.status === "TRIAL" && sub.autoRenew);
}

/** Gói cần theo dõi hạn: đang dùng hoặc dùng thử (kể cả không tự gia hạn — để kịp hủy) */
export function isTracked(sub: Pick<SubscriptionLike, "status">): boolean {
  return sub.status === "ACTIVE" || sub.status === "TRIAL";
}

export function classifyUrgency(
  sub: Pick<SubscriptionLike, "status" | "nextBillingDate" | "remindDaysBefore">,
  now: Date = new Date()
): SubscriptionUrgency {
  if (!isTracked(sub)) return "INACTIVE";
  const d = daysUntilBilling(sub.nextBillingDate, now);
  if (d < 0) return "OVERDUE";
  if (d === 0) return "DUE_TODAY";
  if (d <= Math.max(0, sub.remindDaysBefore)) return "URGENT";
  if (d <= 7) return "UPCOMING_WEEK";
  if (d <= 30) return "UPCOMING_MONTH";
  return "LATER";
}

/** Có đếm vào badge trên Sidebar không (quá hạn, hôm nay, hoặc trong ngưỡng nhắc — tối thiểu 3 ngày) */
export function isDueForBadge(
  sub: Pick<SubscriptionLike, "status" | "nextBillingDate" | "remindDaysBefore">,
  now: Date = new Date()
): boolean {
  if (!isTracked(sub)) return false;
  return daysUntilBilling(sub.nextBillingDate, now) <= Math.max(sub.remindDaysBefore, 3);
}

export interface UpcomingSubscription {
  id: string;
  name: string;
  serviceGroup: SubscriptionGroup;
  status: SubscriptionStatus;
  vndAmount: number;
  originalAmount: number;
  currency: SubscriptionCurrency;
  nextBillingDate: string;
  daysUntil: number;
  urgency: SubscriptionUrgency;
}

/** Gói quá hạn / sắp đến hạn (≤ 7 ngày hoặc trong ngưỡng nhắc), gần hạn nhất trước */
export function getUpcomingSubscriptions(
  subs: SubscriptionLike[],
  defaultUsdRate: number | null | undefined,
  now: Date = new Date(),
  limit = 5
): { items: UpcomingSubscription[]; totalCount: number; totalVnd: number; hasOverdue: boolean } {
  const all = subs
    .filter((s) => isTracked(s))
    .map((s) => ({ s, days: daysUntilBilling(s.nextBillingDate, now) }))
    .filter(({ s, days }) => days <= Math.max(7, s.remindDaysBefore))
    .sort((a, b) => a.days - b.days)
    .map(({ s, days }) => ({
      id: s.id,
      name: s.name,
      serviceGroup: s.serviceGroup,
      status: s.status,
      vndAmount: toVndAmount(s, defaultUsdRate),
      originalAmount: s.amount,
      currency: s.currency,
      nextBillingDate: asDate(s.nextBillingDate).toISOString(),
      daysUntil: days,
      urgency: classifyUrgency(s, now),
    }));
  return {
    items: all.slice(0, limit),
    totalCount: all.length,
    totalVnd: all.reduce((sum, x) => sum + x.vndAmount, 0),
    hasOverdue: all.some((x) => x.daysUntil <= 0),
  };
}

// ─── Dự tính chi phí tháng sau (3 lớp) ──────────────────────────────────────

export interface ForecastCashFlowSource {
  id: string;
  name: string;
  amount: number;
  frequency: CashFlowFrequencyValue;
  dayOfMonth?: number | null;
  nextExpectedDate: Date | string;
  isActive: boolean;
  isBill: boolean;
  categoryId?: string | null;
}

export interface ForecastInstallment {
  id: string;
  name: string;
  principal: number;
  months: number;
  feeAmount: number;
  startDate: Date | string;
  walletName?: string | null;
  statementDay?: number | null;
}

export interface ForecastDebt {
  id: string;
  person: string;
  amount: number;
  paidAmount: number;
  direction: string;
  status: string;
  dueDate?: Date | string | null;
  note?: string | null;
}

export interface ForecastTransaction {
  amount: number;
  type: "INCOME" | "EXPENSE" | string;
  recordedAt: Date | string;
  /** Chuyển khoản nội bộ — không phải thu/chi thật */
  isTransfer?: boolean;
  /** Loại của danh mục (EXPENSE / INCOME / DEBT / INVEST / SAVINGS) */
  categoryType?: string | null;
}

export interface ForecastInput {
  now?: Date;
  usdToVndRate: number;
  subscriptions: SubscriptionLike[];
  cashFlowSources?: ForecastCashFlowSource[];
  installments?: ForecastInstallment[];
  debts?: ForecastDebt[];
  /** Giao dịch từ đầu tháng T-3 tới nay */
  transactions?: ForecastTransaction[];
  currentMonthBudgetTotal?: number;
}

export interface Layer1Item {
  kind: "SUBSCRIPTION" | "BILL";
  id: string;
  name: string;
  group: SubscriptionGroup;
  dates: string[];
  occurrences: number;
  vndAmount: number;
  originalAmount: number;
  currency: SubscriptionCurrency;
  isTrial: boolean;
  walletName: string | null;
  /** Hóa đơn [BILL] trùng với một gói đăng ký → không cộng vào tổng */
  duplicateOf?: string;
}

export interface Layer2Item {
  kind: "INSTALLMENT" | "DEBT";
  id: string;
  name: string;
  detail: string;
  vndAmount: number;
}

export interface NextMonthForecast {
  month: { year: number; month: number; label: string; start: string; end: string };
  layer1: {
    items: Layer1Item[];
    total: number;
    aiTotal: number;
    aiCount: number;
    aiSharePercent: number;
    byGroup: { group: SubscriptionGroup; total: number; count: number }[];
    monthlyNormalizedTotal: number;
    yearlyProjection: number;
  };
  layer2: { items: Layer2Item[]; total: number };
  layer3: {
    monthlyHistory: { label: string; year: number; month: number; total: number }[];
    monthsWithData: number;
    avgMonthlyTotalExpense: number;
    estimatedFixedOverlap: number;
    estimatedVariableSpending: number;
  };
  income: { expected: number; source: "CASH_FLOW" | "HISTORY_AVG" | "NONE" };
  currentMonthBudgetTotal: number;
  projectedTotalAllLayers: number;
  projectedNetBalance: number;
  subscriptionToIncomeRatio: number | null;
}

/** Chuẩn hóa tên để so khớp trùng (bỏ dấu, ký tự đặc biệt, hoa thường) */
export function normalizeServiceName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .replace(/\[bill\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Hóa đơn định kỳ [BILL] (trang Dòng tiền) có phải chính là một gói đăng ký đã khai báo?
 * Trùng khi tên chuẩn hóa trùng / chứa nhau (≥ 4 ký tự), hoặc cùng danh mục & số tiền lệch ≤ 15%.
 */
export function findDuplicateSubscription(
  bill: Pick<ForecastCashFlowSource, "name" | "amount" | "categoryId">,
  subs: SubscriptionLike[],
  defaultUsdRate: number
): SubscriptionLike | undefined {
  const billName = normalizeServiceName(bill.name);
  return subs.find((s) => {
    if (s.status === "CANCELLED") return false;
    const subName = normalizeServiceName(s.name);
    if (billName && subName) {
      if (billName === subName) return true;
      const [short, long] = billName.length <= subName.length ? [billName, subName] : [subName, billName];
      if (short.length >= 4 && ` ${long} `.includes(` ${short} `)) return true;
    }
    if (bill.categoryId && s.categoryId === bill.categoryId) {
      const vnd = toVndAmount(s, defaultUsdRate);
      return vnd > 0 && Math.abs(vnd - bill.amount) / vnd <= 0.15;
    }
    return false;
  });
}

function buildLayer1(input: ForecastInput, m: MonthInfo) {
  const rate = input.usdToVndRate;
  const items: Layer1Item[] = [];
  let monthlyNormalizedTotal = 0;
  let aiCount = 0;

  for (const s of input.subscriptions) {
    if (!isBillable(s)) continue;
    monthlyNormalizedTotal += toMonthlyEquivalentVnd(s, rate);
    if (s.serviceGroup === "AI") aiCount++;
    const dates = getOccurrencesInRange(s.nextBillingDate, s.billingCycle, s.billingDay, m.start, m.end);
    if (dates.length === 0) continue;
    const per = toVndAmount(s, rate);
    items.push({
      kind: "SUBSCRIPTION",
      id: s.id,
      name: s.name,
      group: s.serviceGroup,
      dates: dates.map((d) => d.toISOString()),
      occurrences: dates.length,
      vndAmount: per * dates.length,
      originalAmount: s.amount,
      currency: s.currency,
      isTrial: s.status === "TRIAL",
      walletName: s.walletName ?? null,
    });
  }

  for (const b of input.cashFlowSources ?? []) {
    if (!b.isActive || !b.isBill) continue;
    const dup = findDuplicateSubscription(b, input.subscriptions, rate);
    if (!dup) {
      const perMonth =
        b.frequency === "WEEKLY" ? (b.amount * 52) / 12
        : b.frequency === "BIWEEKLY" ? (b.amount * 26) / 12
        : b.frequency === "QUARTERLY" ? b.amount / 3
        : b.frequency === "YEARLY" ? b.amount / 12
        : b.frequency === "ONE_TIME" ? 0
        : b.amount;
      monthlyNormalizedTotal += Math.round(perMonth);
    }
    const dates = getOccurrencesInRange(b.nextExpectedDate, b.frequency, b.dayOfMonth, m.start, m.end);
    if (dates.length === 0) continue;
    items.push({
      kind: "BILL",
      id: b.id,
      name: b.name,
      group: "UTILITY",
      dates: dates.map((d) => d.toISOString()),
      occurrences: dates.length,
      vndAmount: Math.round(b.amount) * dates.length,
      originalAmount: b.amount,
      currency: "VND",
      isTrial: false,
      walletName: null,
      ...(dup ? { duplicateOf: dup.name } : {}),
    });
  }

  const counted = items.filter((i) => !i.duplicateOf);
  const total = counted.reduce((s, i) => s + i.vndAmount, 0);
  const aiTotal = counted.filter((i) => i.group === "AI").reduce((s, i) => s + i.vndAmount, 0);
  const groupMap = new Map<SubscriptionGroup, { total: number; count: number }>();
  for (const i of counted) {
    const g = groupMap.get(i.group) ?? { total: 0, count: 0 };
    g.total += i.vndAmount;
    g.count += 1;
    groupMap.set(i.group, g);
  }
  items.sort((a, b) => a.dates[0].localeCompare(b.dates[0]));

  return {
    items,
    total,
    aiTotal,
    aiCount,
    aiSharePercent: total > 0 ? Math.round((aiTotal / total) * 1000) / 10 : 0,
    byGroup: [...groupMap.entries()]
      .map(([group, v]) => ({ group, ...v }))
      .sort((a, b) => b.total - a.total),
    monthlyNormalizedTotal,
    yearlyProjection: monthlyNormalizedTotal * 12,
  };
}

function buildLayer2(input: ForecastInput, m: MonthInfo) {
  const items: Layer2Item[] = [];
  // Mốc cuối tháng hiện tại & cuối tháng sau (ms cuối cùng theo giờ VN)
  const endOfThisMonth = new Date(m.start.getTime() - 1);
  const endOfTargetMonth = new Date(m.end.getTime() - 1);

  for (const inst of input.installments ?? []) {
    const months = Math.max(1, Math.floor(inst.months || 1));
    const before = getInstallmentDueCount(inst, inst.statementDay, endOfThisMonth);
    const after = getInstallmentDueCount(inst, inst.statementDay, endOfTargetMonth);
    if (after <= before) continue;
    const schedule = getInstallmentSchedule(inst);
    const amount = fromCents(schedule.slice(before, after).reduce((s, v) => s + toCents(v), 0));
    if (amount <= 0) continue;
    items.push({
      kind: "INSTALLMENT",
      id: inst.id,
      name: inst.name,
      detail: `Trả góp kỳ ${after}/${months}${inst.walletName ? ` · ${inst.walletName}` : ""}`,
      vndAmount: Math.round(amount),
    });
  }

  for (const d of input.debts ?? []) {
    if (d.direction !== "OWE" || d.status === "PAID") continue;
    const remaining = Math.max(0, fromCents(toCents(d.amount) - toCents(d.paidAmount)));
    if (remaining <= 0) continue;

    const { schedule } = parseDebtMetadata(d.note);
    if (schedule?.isMonthly && schedule.months && schedule.months > 0) {
      const amort = calculateDebtAmortization(
        d.amount,
        schedule.hasInterest ? schedule.rate ?? 0 : 0,
        schedule.rateType ?? "year",
        schedule.months,
        schedule.method ?? "annuity",
        schedule.startDate ?? null,
        d.paidAmount
      );
      // Cùng quy ước với calculateDebtAmortization: kỳ m rơi vào tháng (tháng bắt đầu + m)
      const base = schedule.startDate ? new Date(schedule.startDate) : new Date();
      const row = amort.rows.find((r) => {
        const rowDate = new Date(base.getFullYear(), base.getMonth() + r.month, 1);
        return rowDate.getFullYear() === m.year && rowDate.getMonth() + 1 === m.month;
      });
      if (row && !row.isPaid) {
        items.push({
          kind: "DEBT",
          id: d.id,
          name: d.person,
          detail: `Kỳ ${row.month}/${schedule.months} theo lịch trả nợ`,
          vndAmount: Math.round(Math.min(row.payment, remaining)),
        });
      }
      continue;
    }

    if (d.dueDate) {
      const due = asDate(d.dueDate);
      if (due >= m.start && due < m.end) {
        items.push({
          kind: "DEBT",
          id: d.id,
          name: d.person,
          detail: `Đến hạn ${vnYearMonth(due).day}/${m.month}`,
          vndAmount: Math.round(remaining),
        });
      }
    }
  }

  return { items, total: items.reduce((s, i) => s + i.vndAmount, 0) };
}

/** Thu/chi thật của tháng: loại chuyển khoản nội bộ và giao dịch nợ / đầu tư / tiết kiệm */
function isRealFlow(t: ForecastTransaction, type: "INCOME" | "EXPENSE"): boolean {
  if (t.type !== type || t.isTransfer) return false;
  return !t.categoryType || t.categoryType === type;
}

function monthlyTotals(txs: ForecastTransaction[], type: "INCOME" | "EXPENSE", now: Date) {
  const cur = vnYearMonth(now);
  const months = [3, 2, 1].map((back) => addMonthsYM(cur.year, cur.month, -back));
  const totals = months.map(() => 0);
  for (const t of txs) {
    if (!isRealFlow(t, type)) continue;
    const ym = vnYearMonth(t.recordedAt);
    const idx = months.findIndex((x) => x.year === ym.year && x.month === ym.month);
    if (idx !== -1) totals[idx] += toCents(t.amount);
  }
  return months.map((x, i) => ({
    label: `T${x.month}/${x.year}`,
    year: x.year,
    month: x.month,
    total: Math.round(fromCents(totals[i])),
  }));
}

export function computeNextMonthForecast(input: ForecastInput): NextMonthForecast {
  const now = input.now ?? new Date();
  const m = getNextMonthInfo(now);
  const layer1 = buildLayer1(input, m);
  const layer2 = buildLayer2(input, m);

  // Lớp 3: chi tiêu thật 3 tháng gần nhất (đủ tháng, không tính tháng hiện tại đang dở)
  const monthlyHistory = monthlyTotals(input.transactions ?? [], "EXPENSE", now);
  const withData = monthlyHistory.filter((h) => h.total > 0);
  const avgMonthlyTotalExpense = withData.length
    ? Math.round(withData.reduce((s, h) => s + h.total, 0) / withData.length)
    : 0;
  // Gói đăng ký & hóa đơn cố định đã nằm trong lịch sử chi → trừ ra để không cộng 2 lần
  const estimatedFixedOverlap = Math.min(avgMonthlyTotalExpense, layer1.monthlyNormalizedTotal);
  const estimatedVariableSpending = Math.max(0, avgMonthlyTotalExpense - estimatedFixedOverlap);

  // Thu nhập dự kiến: nguồn thu định kỳ rơi vào tháng sau; chưa khai báo → bình quân thu 3 tháng
  const incomeSources = (input.cashFlowSources ?? []).filter((s) => s.isActive && !s.isBill);
  let expected = 0;
  for (const s of incomeSources) {
    const n = getOccurrencesInRange(s.nextExpectedDate, s.frequency, s.dayOfMonth, m.start, m.end).length;
    expected += Math.round(s.amount) * n;
  }
  let source: NextMonthForecast["income"]["source"] = expected > 0 ? "CASH_FLOW" : "NONE";
  if (expected === 0) {
    const incomeHistory = monthlyTotals(input.transactions ?? [], "INCOME", now).filter((h) => h.total > 0);
    if (incomeHistory.length) {
      expected = Math.round(incomeHistory.reduce((s, h) => s + h.total, 0) / incomeHistory.length);
      source = "HISTORY_AVG";
    }
  }

  const projectedTotalAllLayers = layer1.total + layer2.total + estimatedVariableSpending;
  return {
    month: { year: m.year, month: m.month, label: m.label, start: m.start.toISOString(), end: m.end.toISOString() },
    layer1,
    layer2,
    layer3: {
      monthlyHistory,
      monthsWithData: withData.length,
      avgMonthlyTotalExpense,
      estimatedFixedOverlap,
      estimatedVariableSpending,
    },
    income: { expected, source },
    currentMonthBudgetTotal: Math.round(input.currentMonthBudgetTotal ?? 0),
    projectedTotalAllLayers,
    projectedNetBalance: expected - projectedTotalAllLayers,
    subscriptionToIncomeRatio: expected > 0 ? Math.round((layer1.total / expected) * 1000) / 10 : null,
  };
}

/** Tổng dự tính theo các lớp đang bật (dùng trên client khi bật/tắt) */
export function sumForecastLayers(
  f: Pick<NextMonthForecast, "layer1" | "layer2" | "layer3">,
  layers: { fixed: boolean; commitments: boolean; variable: boolean }
): number {
  return (
    (layers.fixed ? f.layer1.total : 0) +
    (layers.commitments ? f.layer2.total : 0) +
    (layers.variable ? f.layer3.estimatedVariableSpending : 0)
  );
}

/** Chỉ chấp nhận link http/https (chặn javascript:, data:...) */
export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /^https?:\/\/[^\s]+$/i.test(raw.trim());
}
