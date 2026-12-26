import { createHash } from "crypto";

export interface ParsedInboxMessage {
  amount: number;
  type: "INCOME" | "EXPENSE";
  note: string;
  recordedAt: Date;
  accountHint?: string;
  bankHint?: string;
  dedupeKey: string;
  isBankAlert: boolean;
}

const MAX_AMOUNT = 100_000_000_000; // 100 tỷ VNĐ

/** Đọc chuỗi số tiền VN: "1.250.000", "1,250,000", "45k", "45k5", "2tr5", "1.5tr", "65000" */
export function parseVietnameseAmount(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;

  // Dạng ghép: "2tr5" → 2.500.000, "1tr25" → 1.250.000, "45k5" → 45.500
  const compoundTr = s.match(/^(\d+)(?:tr|trieu|triệu|m)(\d{1,3})$/i);
  if (compoundTr) {
    const whole = Number(compoundTr[1]);
    const frac = Number(compoundTr[2]) / Math.pow(10, compoundTr[2].length);
    const val = Math.round((whole + frac) * 1_000_000);
    return val > 0 && val <= MAX_AMOUNT ? val : null;
  }

  const compoundK = s.match(/^(\d+)k(\d{1,2})$/i);
  if (compoundK) {
    const whole = Number(compoundK[1]);
    const frac = Number(compoundK[2]) / Math.pow(10, compoundK[2].length);
    const val = Math.round((whole + frac) * 1_000);
    return val > 0 && val <= MAX_AMOUNT ? val : null;
  }

  // Dạng có hậu tố: "45k", "1.5tr", "2,5tr", "500nghin"
  const suffixed = s.match(/^(\d+(?:[.,]\d+)?)(k|nghin|nghìn|ngan|ngàn|tr|trieu|triệu|m)$/i);
  if (suffixed) {
    const num = Number(suffixed[1].replace(",", "."));
    const unit = suffixed[2].toLowerCase();
    const mult = unit.startsWith("tr") || unit === "m" ? 1_000_000 : 1_000;
    const val = Math.round(num * mult);
    return Number.isFinite(val) && val > 0 && val <= MAX_AMOUNT ? val : null;
  }

  // Số thuần (có thể có dấu chấm / phẩy hàng nghìn và phần thập phân 1-2 chữ số)
  const plain = s.replace(/(?:vnd|vnđ|đ|d)$/i, "");
  if (!/^\d[\d.,]*$/.test(plain)) return null;

  // Nếu dấu cuối cùng theo sau 1–2 chữ số → thập phân; nếu theo sau 3 chữ số → phân cách nghìn
  let normalized = plain;
  const lastSep = Math.max(plain.lastIndexOf("."), plain.lastIndexOf(","));
  if (lastSep !== -1) {
    const after = plain.slice(lastSep + 1);
    if (after.length === 1 || after.length === 2) {
      normalized = plain.slice(0, lastSep).replace(/[.,]/g, "") + "." + after;
    } else {
      normalized = plain.replace(/[.,]/g, "");
    }
  }

  const val = Number(normalized);
  return Number.isFinite(val) && val > 0 && val <= MAX_AMOUNT ? Math.round(val * 100) / 100 : null;
}

const BANK_PATTERNS: [RegExp, string][] = [
  [/\b(?:vcb|vietcombank)\b/i, "Vietcombank"],
  [/\b(?:tcb|techcombank)\b/i, "Techcombank"],
  [/\b(?:tpb|tpbank)\b/i, "TPBank"],
  [/\b(?:mb|mbbank)\b/i, "MB"],
  [/\b(?:bidv)\b/i, "BIDV"],
  [/\b(?:vietinbank|icb)\b/i, "VietinBank"],
  [/\b(?:acb)\b/i, "ACB"],
  [/\b(?:vpbank|vpb)\b/i, "VPBank"],
  [/\b(?:sacombank|stb)\b/i, "Sacombank"],
  [/\b(?:vib)\b/i, "VIB"],
  [/\b(?:momo)\b/i, "MoMo"],
  [/\b(?:zalopay)\b/i, "ZaloPay"],
];

function detectBank(text: string): string | undefined {
  for (const [re, name] of BANK_PATTERNS) {
    if (re.test(text)) return name;
  }
  return undefined;
}

/** Tách nội dung biến động số dư từ SMS / Notification ngân hàng VN */
function parseBankNotification(text: string, now: Date): Omit<ParsedInboxMessage, "dedupeKey"> | null {
  // Tìm mẫu giao dịch có dấu +/- kèm đơn vị VND / đ (ưu tiên đứng sau GD: / PS: / So tien GD: / TK)
  const signedMatch =
    text.match(/(?:GD|PS|So tien(?:\s*GD)?|Biến động|Thay đổi)?\s*[:|]?\s*([+-])\s*([\d.,]+)\s*(?:VND|VNĐ|đ|d\b)/i) ??
    text.match(/(?:^|[\s|:])([+-])\s*([\d.,]{4,})\b/);

  if (!signedMatch) return null;

  const sign = signedMatch[1];
  const amount = parseVietnameseAmount(signedMatch[2]);
  if (!amount) return null;

  // Lấy phần nội dung chuyển khoản (ND: / Noi dung: / Ref: / Mo ta:)
  const noteMatch = text.match(/(?:ND|N[oộ]i\s*dung|Di[eễ]n\s*gi[aả]i|M[oô]\s*t[aả])\s*[:\-]\s*([^|\n]+)/i);
  const cleanNote = (noteMatch?.[1] ?? text)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);

  // Lấy 4 số cuối tài khoản nếu có (TK 1903...1234 hoặc xxxx1234)
  const accMatch = text.match(/(?:TK|Tài khoản|STK)\s*[:.]?\s*[xX*0-9-]*?(\d{4})\b/i);
  const bankHint = detectBank(text);

  return {
    amount,
    type: sign === "+" ? "INCOME" : "EXPENSE",
    note: cleanNote,
    recordedAt: now,
    accountHint: accMatch?.[1],
    bankHint,
    isBankAlert: true,
  };
}

/** Tách tin nhắn nhập nhanh: "cafe 45k", "+lương 18tr", "ăn trưa 65.000", "thu 500k hoàn tiền" */
function parseQuickText(text: string, now: Date): Omit<ParsedInboxMessage, "dedupeKey"> | null {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;

  let type: "INCOME" | "EXPENSE" = "EXPENSE";
  let working = cleaned;

  // Dấu hiệu khoản thu ở đầu tin nhắn hoặc trước số tiền
  if (/^\+/.test(working) || /^(?:thu|nhận|nhan|lương|luong|thưởng|thuong)\b/i.test(working)) {
    type = "INCOME";
    working = working.replace(/^\+\s*/, "");
  } else if (/^-/.test(working) || /^(?:chi|trả|tra|mua)\b/i.test(working)) {
    type = "EXPENSE";
    working = working.replace(/^-\s*/, "");
  }

  // Dạng có hàng nghìn phải đứng trước, nếu không "2.500.000" bị cắt còn "2.500"
  const tokenRegex = /(?<![\d.,])([+-]?)(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)(?:\s*(tr(?:ieu|iệu)?\d{0,3}|k\d{0,2}|nghin|nghìn|ngan|ngàn|m)(?![\p{L}\d]))?(?:\s*(?:vnd|vnđ|đ|d)(?![\p{L}\d]))?(?![\d\p{L}])/giu;
  let best: { match: RegExpExecArray; amount: number; sign: string; rank: number } | null = null;

  for (const m of working.matchAll(tokenRegex)) {
    const digits = m[2];
    const unit = m[3] ?? "";
    const amt = parseVietnameseAmount(digits + unit);
    if (!amt) continue;
    const plain = !unit && !/[.,]/.test(digits);
    // Số trần: bỏ số điện thoại (bắt đầu bằng 0) và số đếm nhỏ ("2 tô")
    if (plain && (digits.startsWith("0") || amt < 1000)) continue;
    // Ưu tiên số có đơn vị (45k), rồi số có dấu hàng nghìn, rồi số trần, cuối cùng là số giống năm
    const rank = unit ? 3 : !plain ? 2 : /^20\d{2}$/.test(digits) ? 0 : 1;
    if (!best || rank > best.rank || (rank === best.rank && amt > best.amount)) best = { match: m, amount: amt, sign: m[1], rank };
  }

  if (!best) return null;
  if (best.sign === "+") type = "INCOME";
  if (best.sign === "-") type = "EXPENSE";

  const idx = best.match.index ?? 0;
  const noteRaw = (working.slice(0, idx) + " " + working.slice(idx + best.match[0].length))
    .replace(/^[\s\-:+]+|[\s\-:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    amount: best.amount,
    type,
    note: (noteRaw || (type === "INCOME" ? "Thu nhập nhanh" : "Chi tiêu nhanh")).slice(0, 220),
    recordedAt: now,
    isBankAlert: false,
  };
}

export function buildInboxDedupeKey(source: string, rawText: string, ref?: string | null, dayKey?: string): string {
  const base = ref?.trim()
    ? `${source}:ref:${ref.trim()}`
    : `${source}:raw:${dayKey ?? ""}:${rawText.trim().toLowerCase().replace(/\s+/g, " ")}`;
  return createHash("sha256").update(base).digest("hex").slice(0, 32);
}

/**
 * Phân tích văn bản gửi vào từ Webhook (SMS/Notification ngân hàng, Email) hoặc Telegram Bot.
 * Trả về null nếu không nhận diện được số tiền hợp lệ.
 */
export function parseInboxMessage(
  rawText: string,
  opts: { source: "WEBHOOK" | "TELEGRAM" | "OFFLINE"; now?: Date; ref?: string | null }
): ParsedInboxMessage | null {
  const now = opts.now ?? new Date();
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const bank = parseBankNotification(trimmed, now);
  const parsed = bank ?? parseQuickText(trimmed, now);
  if (!parsed) return null;

  // Với SMS ngân hàng dùng toàn văn + ngày để chống trùng khi Shortcut/webhook gửi lại;
  // với Telegram cho phép ghi cùng nội dung khác phút bằng ref = message_id.
  const dayKey = now.toISOString().slice(0, 10);
  const dedupeKey = buildInboxDedupeKey(opts.source, trimmed, opts.ref, dayKey);

  return { ...parsed, dedupeKey };
}
