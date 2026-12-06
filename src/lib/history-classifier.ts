/**
 * Phân loại danh mục học từ LỊCH SỬ giao dịch của chính người dùng (pure logic, không AI).
 *
 * Hai tầng:
 *  1. Người bán (merchant): cùng "từ khóa người bán" (extractMerchantKey) với các giao dịch cũ
 *     → lấy danh mục người dùng hay chọn nhất cho người bán đó.
 *  2. Từ ngữ (naive Bayes): khi không có người bán khớp, chấm điểm theo các từ trong diễn giải.
 *     Chỉ dùng khi đủ chắc chắn và khi gợi ý hiện tại là danh mục "khác" (chưa có gì tốt hơn).
 */
import { extractMerchantKey, normalizeText } from "@/lib/category-rules";

export type TxType = "INCOME" | "EXPENSE";

export interface HistoryTx {
  note: string | null | undefined;
  type: string;
  categoryId: string | null | undefined;
}

type Counter = Map<string, number>;

export interface HistoryModel {
  /** `${type}|${merchantKey}` → categoryId → số lần */
  byMerchant: Map<string, Counter>;
  /** type → token → categoryId → số lần */
  tokenCounts: Map<TxType, Map<string, Counter>>;
  /** type → categoryId → số giao dịch */
  categoryTotals: Map<TxType, Counter>;
  /** type → categoryId → tổng số token */
  categoryTokenTotals: Map<TxType, Counter>;
  vocabularySize: number;
  size: number;
}

export interface HistoryPrediction {
  categoryId: string;
  confidence: number;
  reason: "merchant" | "tokens";
  /** Từ khóa người bán khớp (khi reason = merchant) */
  merchantKey?: string;
  /** Số giao dịch cũ làm căn cứ */
  support: number;
}

const TOKEN_NOISE = new Set([
  "TT", "THANH", "TOAN", "CK", "CHUYEN", "KHOAN", "TIEN", "QR", "POS", "VISA", "MASTERCARD", "NAPAS",
  "IBFT", "FT", "TU", "DEN", "CHO", "TAI", "TRA", "NOP", "RUT", "GD", "GIAO", "DICH", "SO", "TK",
  "NGAY", "REF", "TRACE", "MA", "VND", "DONG", "THE", "DEBIT", "CREDIT", "PAYMENT", "PAY",
  "TRANSFER", "FROM", "VIETNAM", "CUA", "VOI", "VAO", "LUC", "NHAN", "GUI", "BANK", "NGAN", "HANG",
]);

/** Ghi chú hệ thống không mang thông tin danh mục */
function isSystemNote(note: string): boolean {
  return note.startsWith("[TRANSFER]");
}

export function tokenize(note: string | null | undefined): string[] {
  if (!note) return [];
  const withoutTags = note.replace(/\[[^\]]*\]/g, " ");
  const tokens = normalizeText(withoutTags)
    .split(" ")
    .filter((t) => t.length >= 3 && !/\d/.test(t) && !TOKEN_NOISE.has(t));
  return [...new Set(tokens)];
}

function bump(counter: Counter, key: string, by = 1) {
  counter.set(key, (counter.get(key) ?? 0) + by);
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  let v = map.get(key);
  if (v === undefined) {
    v = create();
    map.set(key, v);
  }
  return v;
}

function asTxType(type: string): TxType | null {
  return type === "INCOME" || type === "EXPENSE" ? type : null;
}

export function buildHistoryModel(history: HistoryTx[]): HistoryModel {
  const model: HistoryModel = {
    byMerchant: new Map(),
    tokenCounts: new Map(),
    categoryTotals: new Map(),
    categoryTokenTotals: new Map(),
    vocabularySize: 0,
    size: 0,
  };
  const vocabulary = new Set<string>();

  for (const tx of history) {
    const type = asTxType(tx.type);
    const note = (tx.note ?? "").trim();
    if (!type || !tx.categoryId || !note || isSystemNote(note)) continue;
    model.size++;

    bump(getOrCreate(model.categoryTotals, type, () => new Map()), tx.categoryId);

    const merchant = extractMerchantKey(note);
    if (merchant) {
      bump(getOrCreate(model.byMerchant, `${type}|${merchant}`, () => new Map()), tx.categoryId);
    }

    const tokens = tokenize(note);
    const tokenMap = getOrCreate(model.tokenCounts, type, () => new Map());
    for (const token of tokens) {
      vocabulary.add(token);
      bump(getOrCreate(tokenMap, token, () => new Map()), tx.categoryId);
    }
    bump(getOrCreate(model.categoryTokenTotals, type, () => new Map()), tx.categoryId, tokens.length);
  }

  model.vocabularySize = vocabulary.size;
  return model;
}

function topOf(counter: Counter): { key: string; count: number; total: number } | null {
  let best: { key: string; count: number } | null = null;
  let total = 0;
  for (const [key, count] of counter) {
    total += count;
    if (!best || count > best.count) best = { key, count };
  }
  return best ? { ...best, total } : null;
}

/** Ngưỡng tối thiểu để tin vào lịch sử */
const MERCHANT_MIN_SHARE = 0.6;
const TOKEN_MIN_PROBABILITY = 0.75;
const TOKEN_MIN_KNOWN = 2;

export function predictFromHistory(
  model: HistoryModel,
  note: string | null | undefined,
  type: TxType,
  validCategoryIds?: Set<string>
): HistoryPrediction | null {
  if (!note || model.size === 0) return null;
  const isValid = (id: string) => !validCategoryIds || validCategoryIds.has(id);

  // ── Tầng 1: người bán ──
  const merchant = extractMerchantKey(note);
  if (merchant) {
    const counter = model.byMerchant.get(`${type}|${merchant}`);
    const top = counter ? topOf(counter) : null;
    if (top && isValid(top.key)) {
      const share = top.count / top.total;
      if (share >= MERCHANT_MIN_SHARE) {
        // 1 lần: 0.8 · nhiều lần nhất quán: tới 0.97
        const confidence = Math.min(0.97, 0.75 + 0.05 * Math.min(top.count, 4)) * share;
        return { categoryId: top.key, confidence: Math.round(confidence * 100) / 100, reason: "merchant", merchantKey: merchant, support: top.count };
      }
    }
  }

  // ── Tầng 2: naive Bayes theo từ ──
  const totals = model.categoryTotals.get(type);
  const tokenMap = model.tokenCounts.get(type);
  const tokenTotals = model.categoryTokenTotals.get(type);
  if (!totals || !tokenMap || !tokenTotals) return null;

  const tokens = tokenize(note).filter((t) => tokenMap.has(t));
  if (tokens.length < TOKEN_MIN_KNOWN) return null;

  const docs = [...totals.values()].reduce((a, b) => a + b, 0);
  const V = Math.max(1, model.vocabularySize);
  const scores: { id: string; logP: number }[] = [];
  for (const [categoryId, catDocs] of totals) {
    if (!isValid(categoryId)) continue;
    let logP = Math.log(catDocs / docs);
    const denom = (tokenTotals.get(categoryId) ?? 0) + V;
    for (const t of tokens) {
      const c = tokenMap.get(t)?.get(categoryId) ?? 0;
      logP += Math.log((c + 1) / denom);
    }
    scores.push({ id: categoryId, logP });
  }
  if (scores.length === 0) return null;

  const max = Math.max(...scores.map((s) => s.logP));
  const expSum = scores.reduce((a, s) => a + Math.exp(s.logP - max), 0);
  scores.sort((a, b) => b.logP - a.logP);
  const best = scores[0];
  const probability = 1 / expSum; // exp(best - max) = 1
  if (probability < TOKEN_MIN_PROBABILITY) return null;

  const support = tokens.reduce((a, t) => a + (tokenMap.get(t)?.get(best.id) ?? 0), 0);
  if (support < 2) return null;

  return {
    categoryId: best.id,
    confidence: Math.round(Math.min(0.9, probability * 0.9) * 100) / 100,
    reason: "tokens",
    support,
  };
}

export interface HistoryApplicable {
  note?: string;
  type: TxType;
  categoryName: string;
  confidence: number;
  categorySource?: "rule" | "ai" | "local" | "history";
  suggestedCategoryName?: string;
}

/** Danh mục "khác" (mặc định khi bộ đọc không nhận ra) — chuẩn hóa không dấu */
export function isFallbackCategoryName(name: string): boolean {
  const n = normalizeText(name);
  return n === "CHI TIEU KHAC" || n === "THU NHAP KHAC" || n === "KHAC" || n === "OTHER";
}

/**
 * Áp dụng gợi ý từ lịch sử lên giao dịch import (chạy SAU quy tắc đã học).
 * - Không đụng giao dịch đã được quy tắc gán (quy tắc là lựa chọn tường minh của người dùng).
 * - Người bán khớp: ghi đè gợi ý của bộ đọc/AI nếu khác.
 * - Theo từ ngữ: chỉ thay khi gợi ý hiện tại là danh mục "khác".
 */
export function applyHistorySuggestions<T extends HistoryApplicable>(
  transactions: T[],
  model: HistoryModel,
  categoryNameById: Map<string, string>
): { transactions: T[]; appliedCount: number } {
  if (model.size === 0) return { transactions, appliedCount: 0 };
  const valid = new Set(categoryNameById.keys());
  let appliedCount = 0;

  const result = transactions.map((t) => {
    if (t.categorySource === "rule") return t;
    const prediction = predictFromHistory(model, t.note, t.type, valid);
    if (!prediction) return t;
    if (prediction.reason === "tokens" && !isFallbackCategoryName(t.categoryName)) return t;

    const name = categoryNameById.get(prediction.categoryId);
    if (!name) return t;
    if (name === t.categoryName) {
      return { ...t, confidence: Math.max(t.confidence, prediction.confidence) };
    }
    appliedCount++;
    return {
      ...t,
      categoryName: name,
      confidence: prediction.confidence,
      categorySource: "history" as const,
      suggestedCategoryName: name,
    };
  });

  return { transactions: result, appliedCount };
}
