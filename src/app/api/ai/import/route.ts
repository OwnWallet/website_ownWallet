import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { parseDocument } from "@/lib/ai/parseDocument";
import { isZipSizeSafe } from "@/lib/ai/zip-guard";
import { reconcileTransactionsWithDb } from "@/lib/ai/reconcile";
import { db } from "@/lib/db";
import { applyCategoryRules } from "@/lib/category-rules";
import { getCategoryRules } from "@/lib/category-rules-db";
import { applyHistorySuggestions } from "@/lib/history-classifier";
import { suggestStatementTag } from "@/lib/constants";
import { loadHistoryModel } from "@/lib/history-model-db";
import { rateLimit, formatRetryAfter } from "@/lib/rate-limit";

const MAX_FILE_SIZE = parseInt(process.env.AI_MAX_FILE_SIZE_BYTES ?? String(10 * 1024 * 1024), 10);
// Phần dư cho boundary/field khác của multipart
const MAX_BODY_SIZE = MAX_FILE_SIZE + 1024 * 1024;
const MODEL_NAME_REGEX = /^[a-zA-Z0-9.\-_]{3,60}$/;
// Mỗi lần phân tích có thể tốn tới 45s gọi AI — giới hạn theo người dùng để chặn lạm dụng chi phí
const IMPORT_WINDOW_MS = 10 * 60 * 1000;
const IMPORT_MAX_PER_WINDOW = 15;

export const runtime = "nodejs"; // cần nodejs runtime để đọc Buffer

// Mỗi lần gọi AI có timeout riêng (AI_CALL_TIMEOUT_MS) và tổng ≤ 45s để luôn trả kết quả trước 60s
export const maxDuration = 60; // giây

export async function POST(request: NextRequest) {
  // ── Auth ──
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const limit = rateLimit(`ai-import:${userId}`, IMPORT_MAX_PER_WINDOW, IMPORT_WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: `Bạn đã phân tích quá nhiều file. Vui lòng thử lại sau ${formatRetryAfter(limit.retryAfterMs)}.` },
      { status: 429 }
    );
  }

  // ── Chặn body quá lớn trước khi đọc vào bộ nhớ ──
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_SIZE) {
    return NextResponse.json(
      { error: "File quá lớn. Tối đa " + MAX_FILE_SIZE / 1024 / 1024 + "MB." },
      { status: 413 }
    );
  }

  // ── Parse multipart/form-data ──
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Request không hợp lệ. Vui lòng gửi multipart/form-data." },
      { status: 400 }
    );
  }

  const file = formData.get("file") as File | null;
  const requestedModel = (formData.get("model") as string)?.trim() || undefined;

  if (!file || typeof file === "string") {
    return NextResponse.json(
      { error: "Không tìm thấy file trong request." },
      { status: 400 }
    );
  }

  if (file.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "File quá lớn. Tối đa " + MAX_FILE_SIZE / 1024 / 1024 + "MB." },
      { status: 413 }
    );
  }

  if (requestedModel && !MODEL_NAME_REGEX.test(requestedModel)) {
    return NextResponse.json({ error: "Tên model không hợp lệ." }, { status: 400 });
  }

  // ── Đọc file thành Buffer ──
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (!isZipSizeSafe(buffer)) {
    return NextResponse.json({ error: "File Excel bị hỏng hoặc có dung lượng giải nén quá lớn." }, { status: 413 });
  }

  // ── Lấy danh sách category của user để inject vào prompt ──
  const [categories, rules, historyModel] = await Promise.all([
    db.orm.public.Category.select("id", "name").where({ userId }).all(),
    getCategoryRules(userId),
    loadHistoryModel(userId),
  ]);
  const categoryNames = categories.map((c: any) => c.name);
  const categoryNameById = new Map<string, string>(categories.map((c: any) => [c.id, c.name]));

  // ── Gọi AI ──
  try {
    if (request.signal.aborted) {
      return NextResponse.json(
        { error: "Đã dừng phân tích theo yêu cầu của người dùng." },
        { status: 499 }
      );
    }

    const result = await parseDocument(buffer, file.name, categoryNames, requestedModel);

    if (request.signal.aborted) {
      return NextResponse.json(
        { error: "Đã dừng phân tích theo yêu cầu của người dùng." },
        { status: 499 }
      );
    }

    // ── Áp dụng quy tắc phân loại người dùng đã dạy (ưu tiên hơn gợi ý của AI / bộ đọc) ──
    const sourceTag: "ai" | "local" = result.modeUsed === "ai" ? "ai" : "local";
    const { transactions: ruledTransactions, appliedCount: ruleAppliedCount } = applyCategoryRules(
      result.transactions.map((t) => ({ ...t, categorySource: sourceTag })),
      rules,
      categoryNameById
    );

    // ── Gợi ý từ lịch sử giao dịch của chính người dùng (người bán quen thuộc, từ ngữ hay dùng) ──
    const { transactions: historyTransactions, appliedCount: historyAppliedCount } = applyHistorySuggestions(
      ruledTransactions,
      historyModel,
      categoryNameById
    );

    // ── Tag chi tiết mặc định (sau khi quy tắc / lịch sử có thể đã đổi danh mục) — không cần AI ──
    const taggedTransactions = historyTransactions.map((t) => ({
      ...t,
      tag: (t.tag ?? "").trim() || suggestStatementTag(t.note, t.categoryName),
    }));

    // ── Đối chiếu với database để phát hiện trùng lặp ──
    const reconciledTransactions = await reconcileTransactionsWithDb(taggedTransactions, userId);

    const duplicateCount = reconciledTransactions.filter(
      (t) => t.duplicateInfo?.isDuplicate
    ).length;

    return NextResponse.json({
      success: true,
      transactions: reconciledTransactions,
      totalFound: result.totalFound,
      skipped: result.skipped,
      duplicateCount,
      ruleAppliedCount,
      historyAppliedCount,
      modeUsed: result.modeUsed ?? "ai",
      fallbackReason: result.fallbackReason,
      detectedBank: result.detectedBank,
      detectedAccountNumber: result.detectedAccountNumber,
      statementCheck: result.statementCheck,
      ignoredAppendixCount: result.ignoredAppendixCount,
    });
  } catch (err: unknown) {
    // Thông báo lỗi đã được chuẩn hóa trong lib/ai/gemini.ts (timeout / 503 / 429 / API key / model)
    const message = err instanceof Error ? err.message : "Lỗi không xác định khi phân tích file.";
    console.error("[Import] Phân tích thất bại:", message);
    return NextResponse.json({ error: message }, { status: 422 });
  }
}
