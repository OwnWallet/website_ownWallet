import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authenticateApiToken } from "@/lib/api-token";
import { enqueueInboxItem } from "@/lib/inbox-db";
import { buildInboxDedupeKey, parseInboxMessage } from "@/lib/inbox-parser";
import { rateLimit } from "@/lib/rate-limit";

const IngestPayloadSchema = z.object({
  text: z.string().trim().max(2000).optional(),
  amount: z.coerce.number().positive().max(100_000_000_000).optional(),
  type: z.enum(["INCOME", "EXPENSE"]).optional(),
  note: z.string().trim().max(300).optional(),
  categoryId: z.string().trim().max(64).optional(),
  walletId: z.string().trim().max(64).optional(),
  ref: z.string().trim().max(128).optional(),
  recordedAt: z.string().trim().max(64).optional(),
  autoApprove: z.boolean().optional(),
});

/**
 * Webhook nhận biến động số dư / tin nhắn ghi nhanh từ iOS Shortcuts, Android MacroDroid hoặc Email Forwarding.
 * Xác thực: Header `Authorization: Bearer ow_...` (tạo trong Cài đặt → Tích hợp).
 */
export async function POST(req: NextRequest) {
  const auth = await authenticateApiToken(req.headers);
  if (!auth) {
    return NextResponse.json({ error: "API token không hợp lệ hoặc đã bị thu hồi" }, { status: 401 });
  }

  const limit = rateLimit(`webhook:${auth.tokenId}`, 60, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ error: "Vượt giới hạn tốc độ (60 yêu cầu/phút)" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Body phải là JSON hợp lệ" }, { status: 400 });
  }

  const parsed = IngestPayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu không hợp lệ", details: parsed.error.flatten().fieldErrors }, { status: 400 });
  }

  const data = parsed.data;
  const recordedAt = data.recordedAt && !Number.isNaN(Date.parse(data.recordedAt)) ? new Date(data.recordedAt) : new Date();

  let amount = data.amount;
  let type = data.type;
  let note = data.note ?? "";
  let accountHint: string | undefined;
  let bankHint: string | undefined;
  let dedupeKey = "";
  const rawText = data.text || data.note || `${data.type ?? "EXPENSE"} ${data.amount ?? ""}`;

  if (data.text) {
    const extracted = parseInboxMessage(data.text, { source: "WEBHOOK", now: recordedAt, ref: data.ref });
    if (!extracted && !amount) {
      return NextResponse.json(
        { error: "Không nhận diện được số tiền từ nội dung văn bản. Hãy truyền thêm trường amount hoặc dùng dạng 'cafe 45k'." },
        { status: 422 }
      );
    }
    if (extracted) {
      amount = amount ?? extracted.amount;
      type = type ?? extracted.type;
      note = note || extracted.note;
      accountHint = extracted.accountHint;
      bankHint = extracted.bankHint;
      dedupeKey = extracted.dedupeKey;
    }
  }

  if (!amount) {
    return NextResponse.json({ error: "Cần truyền `text` chứa số tiền hoặc truyền trực tiếp `amount`" }, { status: 400 });
  }

  const finalType = type ?? "EXPENSE";
  const finalNote = note || (finalType === "INCOME" ? "Thu nhập từ Webhook" : "Chi tiêu từ Webhook");
  if (!dedupeKey) {
    dedupeKey = buildInboxDedupeKey("WEBHOOK", `${finalType}:${amount}:${finalNote}`, data.ref, recordedAt.toISOString().slice(0, 10));
  }

  try {
    const result = await enqueueInboxItem(auth.userId, {
      source: "WEBHOOK",
      rawText,
      amount,
      type: finalType,
      note: finalNote,
      recordedAt,
      dedupeKey,
      categoryId: data.categoryId ?? null,
      walletId: data.walletId ?? null,
      accountHint,
      bankHint,
      autoApprove: Boolean(data.autoApprove),
    });

    return NextResponse.json(
      {
        ok: true,
        ...result,
        parsed: { amount, type: finalType, note: finalNote, recordedAt: recordedAt.toISOString() },
      },
      { status: result.duplicate ? 200 : 201 }
    );
  } catch (err) {
    console.error("[webhook/ingest] error:", (err as Error)?.message);
    return NextResponse.json({ error: "Không thể lưu giao dịch lúc này" }, { status: 500 });
  }
}
