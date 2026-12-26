"use server";

import { captureItems, type CapturedItem } from "@/lib/ai/capture";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { MAX_EVIDENCE_DATA_URL_LENGTH, isSafeEvidenceDataUrl } from "@/lib/evidence";
import { parseInboxMessage } from "@/lib/inbox-parser";
import { rateLimit } from "@/lib/rate-limit";
import { getSystemSetting } from "@/lib/system-settings";

export interface CapturedTx {
  amount: number;
  type: "INCOME" | "EXPENSE";
  note: string;
  categoryId: string;
  /** ISO; null = không rõ, dùng thời điểm hiện tại */
  recordedAt: string | null;
}
type CaptureResult = { items: CapturedTx[]; error?: string };

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

const hasGemini = async () => Boolean((await getSystemSetting("GEMINI_API_KEY")).trim());

async function capture(userId: string, input: Parameters<typeof captureItems>[0]): Promise<CaptureResult> {
  if (!rateLimit(`capture:${userId}`, 30, 10 * 60_000).ok) return { items: [], error: "Bạn dùng quá nhiều lần. Thử lại sau ít phút." };
  const categories = (await db.orm.public.Category.select("id", "name", "type").where({ userId, isHidden: false }).all()) as { id: string; name: string; type: string }[];
  let found: CapturedItem[];
  try {
    found = await captureItems(input, categories);
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : "Không đọc được nội dung" };
  }
  if (found.length === 0) return { items: [], error: "Không thấy số tiền nào. Thử nói rõ hơn hoặc chụp lại gần hơn." };
  return {
    items: found.map((i) => {
      const at = i.date ? new Date(`${i.date.length === 10 ? `${i.date}T12:00` : i.date.slice(0, 16)}:00+07:00`) : null;
      return {
        amount: i.amount,
        type: i.type,
        note: i.note,
        categoryId: categories.find((c) => c.type === i.type && c.name.toLowerCase() === i.category.toLowerCase())?.id ?? "",
        recordedAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
      };
    }),
  };
}

/** "ăn trưa 65k" đọc ngay tại máy chủ; câu dài hoặc nhiều khoản thì nhờ AI nếu đã cấu hình */
export async function captureText(raw: string): Promise<CaptureResult> {
  const userId = await getUserId();
  const text = typeof raw === "string" ? raw.trim().slice(0, 500) : "";
  if (!text) return { items: [], error: "Chưa có nội dung" };
  const local = parseInboxMessage(text, { source: "WEBHOOK" });
  const simple = local && text.length <= 40 && (text.match(/\d+/g)?.length ?? 0) <= 3 && !/hôm|ngày|tuần|tháng|sáng nay|tối qua|,\s|\svà\s/i.test(text);
  if (!simple && (await hasGemini())) {
    const res = await capture(userId, { text });
    if (!res.error || !local) return res;
  }
  if (!local) return { items: [], error: "Chưa nhận ra số tiền. Thử dạng: ăn trưa 65k" };
  return { items: [{ amount: local.amount, type: local.type, note: local.note, categoryId: "", recordedAt: null }] };
}

export async function captureReceipt(dataUrl: string): Promise<CaptureResult> {
  const userId = await getUserId();
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_EVIDENCE_DATA_URL_LENGTH || !isSafeEvidenceDataUrl(dataUrl)) {
    return { items: [], error: "Ảnh không hợp lệ hoặc quá lớn" };
  }
  if (!(await hasGemini())) return { items: [], error: "Đọc ảnh hóa đơn cần Gemini API key. Thêm khóa trong Cài đặt." };
  const [head, data] = dataUrl.split(",");
  return capture(userId, { image: { mimeType: head.slice(5, head.indexOf(";")), data } });
}
