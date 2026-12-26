"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getCategoryRules } from "@/lib/category-rules-db";
import { findMatchingRule } from "@/lib/category-rules";
import { predictFromHistory, isFallbackCategoryName, type HistoryModel } from "@/lib/history-classifier";
import { loadHistoryModel } from "@/lib/history-model-db";
import { classifyCategoryByKeywords } from "@/lib/ai/localStatementParser";
import { rateLimit } from "@/lib/rate-limit";

export interface CategorySuggestion {
  categoryId: string;
  source: "rule" | "history" | "keyword";
  /** Mô tả ngắn hiển thị cho người dùng */
  reason: string;
}

// Cache mô hình lịch sử theo người dùng trong vài phút (gõ ghi chú gọi nhiều lần liên tiếp)
const MODEL_TTL_MS = 3 * 60 * 1000;
const modelCache = new Map<string, { at: number; model: HistoryModel }>();

async function getHistoryModel(userId: string): Promise<HistoryModel> {
  const cached = modelCache.get(userId);
  if (cached && Date.now() - cached.at < MODEL_TTL_MS) return cached.model;
  const model = await loadHistoryModel(userId);
  modelCache.set(userId, { at: Date.now(), model });
  if (modelCache.size > 500) {
    const oldest = [...modelCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) modelCache.delete(oldest[0]);
  }
  return model;
}

/**
 * Gợi ý danh mục cho giao dịch nhập tay dựa trên ghi chú — không dùng AI.
 * Thứ tự: quy tắc đã dạy → lịch sử giao dịch của người dùng → từ điển từ khóa.
 */
export async function suggestCategory(note: string, type: "INCOME" | "EXPENSE"): Promise<CategorySuggestion | null> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const userId = session.user.id;

  const text = typeof note === "string" ? note.trim().slice(0, 300) : "";
  if (text.length < 3 || (type !== "INCOME" && type !== "EXPENSE")) return null;
  if (!rateLimit(`suggest:${userId}`, 60, 60 * 1000).ok) return null;

  const [categoryRows, rules, model] = await Promise.all([
    db.orm.public.Category.select("id", "name", "type").where({ userId, isHidden: false }).all(),
    getCategoryRules(userId),
    getHistoryModel(userId),
  ]);
  const categories = categoryRows as { id: string; name: string; type: string }[];
  const validIds = new Set(categories.map((c) => c.id));

  const rule = findMatchingRule(text, type, rules);
  if (rule && validIds.has(rule.categoryId)) {
    return { categoryId: rule.categoryId, source: "rule", reason: `Theo quy tắc "${rule.keyword}"` };
  }

  const prediction = predictFromHistory(model, text, type, validIds);
  if (prediction) {
    return {
      categoryId: prediction.categoryId,
      source: "history",
      reason:
        prediction.reason === "merchant"
          ? `Bạn thường xếp "${prediction.merchantKey}" vào danh mục này`
          : "Giống các giao dịch cũ của bạn",
    };
  }

  const sameType = categories.filter((c) => c.type === type);
  const { categoryName } = classifyCategoryByKeywords(text, type, sameType.map((c) => c.name));
  if (!isFallbackCategoryName(categoryName)) {
    const match = sameType.find((c) => c.name === categoryName);
    if (match) return { categoryId: match.id, source: "keyword", reason: "Theo từ khóa trong ghi chú" };
  }

  return null;
}
