import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAutoRolloverBudgets } from "@/lib/budget-rollover";
import { isRealFlow } from "@/lib/finance";
import { enqueueInboxItem } from "@/lib/inbox-db";
import { parseInboxMessage } from "@/lib/inbox-parser";
import { addMoney, subMoney } from "@/lib/money";
import { consumeOneTimeCode } from "@/lib/one-time-code";
import { rateLimit } from "@/lib/rate-limit";
import { escapeHtml, sendTelegramMessage, verifyTelegramWebhookSecret } from "@/lib/telegram";
import { formatCurrency, getFilterDateRange, getVNDateParts, toInstant } from "@/lib/utils";

interface TelegramUpdate {
  message?: {
    message_id?: number;
    text?: string;
    caption?: string;
    date?: number;
    chat?: { id?: number | string; type?: string };
  };
}

async function buildMonthlySummary(userId: string): Promise<string> {
  const nowVN = getVNDateParts(new Date());
  const range = getFilterDateRange(nowVN.month, nowVN.year);
  const txs = (await db.orm.public.Transaction
    .select("amount", "type", "note", "transferGroupId")
    .where((t) => t.userId.eq(userId))
    .where((t) => t.recordedAt.gte(toInstant(range.from)))
    .where((t) => t.recordedAt.lte(toInstant(range.to)))
    .include("category", (c: any) => c.select("type"))
    .all()) as any[];

  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (!isRealFlow(t, t.category?.type)) continue;
    if (t.type === "INCOME") income = addMoney(income, t.amount);
    else expense = addMoney(expense, t.amount);
  }
  const net = subMoney(income, expense);
  const pendingCount = (
    await db.orm.public.InboxItem.select("id").where({ userId, status: "PENDING" }).all()
  ).length;

  return [
    `<b>Tổng quan tháng ${nowVN.month}/${nowVN.year}</b>`,
    `• Thu nhập: <b>+${escapeHtml(formatCurrency(income))}</b>`,
    `• Chi tiêu thực: <b>−${escapeHtml(formatCurrency(expense))}</b>`,
    `• Chênh lệch: <b>${net >= 0 ? "+" : ""}${escapeHtml(formatCurrency(net))}</b>`,
    pendingCount > 0 ? `\n📥 Hộp thư chờ duyệt: <b>${pendingCount}</b> giao dịch` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function buildBudgetsSummary(userId: string): Promise<string> {
  const nowVN = getVNDateParts(new Date());
  const { budgets } = await getAutoRolloverBudgets(userId, nowVN.month, nowVN.year, "ALL");
  if (budgets.length === 0) {
    return `Tháng ${nowVN.month}/${nowVN.year} chưa thiết lập ngân sách nào.`;
  }
  const lines = budgets
    .sort((a, b) => (b.limitAmount > 0 ? b.spent / b.limitAmount : 0) - (a.limitAmount > 0 ? a.spent / a.limitAmount : 0))
    .slice(0, 8)
    .map((b) => {
      const pct = b.limitAmount > 0 ? Math.round((b.spent / b.limitAmount) * 100) : 0;
      const badge = pct >= 100 ? "🔴" : pct >= 80 ? "🟡" : "🟢";
      return `${badge} ${escapeHtml(b.category?.name ?? "Danh mục")}: <b>${pct}%</b> (${escapeHtml(formatCurrency(b.spent))} / ${escapeHtml(formatCurrency(b.limitAmount))})`;
    });
  return `<b>Ngân sách tháng ${nowVN.month}/${nowVN.year}</b>\n${lines.join("\n")}`;
}

const HELP_TEXT = [
  "<b>OwnWallet Telegram Bot</b>",
  "• Nhắn nhanh để lưu vào Hộp thư chờ duyệt: <code>cafe 45k</code>, <code>ăn trưa 65.000</code>, <code>+lương 18tr</code>",
  "• Thêm dấu <code>!</code> ở đầu (VD: <code>!cafe 45k</code>) để ghi thẳng vào Sổ giao dịch",
  "• Chuyển tiếp SMS biến động số dư ngân hàng để tự bóc tách",
  "",
  "<b>Lệnh hỗ trợ:</b>",
  "/thang — Xem thu chi tháng này",
  "/ngansach — Xem tình hình ngân sách",
  "/link MÃ — Liên kết tài khoản",
  "/unlink — Hủy liên kết",
].join("\n");

/**
 * Webhook nhận cập nhật từ Telegram Bot API.
 * Bắt buộc đặt TELEGRAM_WEBHOOK_SECRET khi đăng ký setWebhook (secret_token).
 */
export async function POST(req: NextRequest) {
  if (!verifyTelegramWebhookSecret(req.headers)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let update: TelegramUpdate;
  try {
    update = (await req.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const msg = update.message;
  const chatId = msg?.chat?.id != null ? String(msg.chat.id) : null;
  const rawText = (msg?.text ?? msg?.caption ?? "").trim();

  if (!chatId || !rawText) {
    return NextResponse.json({ ok: true });
  }

  // Chỉ hỗ trợ chat riêng tư để tránh lộ thông tin tài chính trong nhóm
  if (msg?.chat?.type && msg.chat.type !== "private") {
    return NextResponse.json({ ok: true });
  }

  const limit = rateLimit(`tg:${chatId}`, 30, 60_000);
  if (!limit.ok) {
    return NextResponse.json({ ok: true });
  }

  // 1. Lệnh liên kết tài khoản: /start CODE hoặc /link CODE
  const linkMatch = rawText.match(/^\/(?:start|link)(?:@\w+)?\s+([A-Za-z0-9_-]{6,64})$/i);
  if (linkMatch) {
    const userId = await consumeOneTimeCode(linkMatch[1].toUpperCase(), "TELEGRAM_LINK");
    if (!userId) {
      await sendTelegramMessage(
        chatId,
        "❌ Mã liên kết không hợp lệ hoặc đã hết hạn. Hãy mở <b>Cài đặt → Tích hợp</b> trên OwnWallet để lấy mã mới."
      );
      return NextResponse.json({ ok: true });
    }

    await db.transaction(async (tx: any) => {
      await tx.orm.public.TelegramLink.where({ userId }).deleteAll();
      await tx.orm.public.TelegramLink.where({ chatId }).deleteAll();
      await tx.orm.public.TelegramLink.create({ userId, chatId });
    });

    await sendTelegramMessage(chatId, "✅ Đã liên kết tài khoản OwnWallet thành công!\n\n" + HELP_TEXT);
    return NextResponse.json({ ok: true });
  }

  if (/^\/(?:start|help)(?:@\w+)?$/i.test(rawText)) {
    await sendTelegramMessage(
      chatId,
      "Chào bạn! Để kết nối tài khoản, mở <b>Cài đặt → Tích hợp → Telegram Bot</b> trên OwnWallet để lấy mã rồi gửi:\n<code>/link MÃ_CỦA_BẠN</code>\n\n" +
        HELP_TEXT
    );
    return NextResponse.json({ ok: true });
  }

  // 2. Tra cứu tài khoản đã liên kết
  const link = (await db.orm.public.TelegramLink.where({ chatId }).first()) as { id: string; userId: string } | null;
  if (!link) {
    await sendTelegramMessage(
      chatId,
      "🔒 Tài khoản Telegram này chưa được liên kết với OwnWallet. Hãy vào <b>Cài đặt → Tích hợp</b> lấy mã rồi gửi <code>/link MÃ</code>."
    );
    return NextResponse.json({ ok: true });
  }

  // 3. Các lệnh điều khiển
  if (/^\/unlink(?:@\w+)?$/i.test(rawText)) {
    await db.orm.public.TelegramLink.where({ id: link.id }).deleteAll();
    await sendTelegramMessage(chatId, "🔓 Đã hủy liên kết Telegram với tài khoản OwnWallet.");
    return NextResponse.json({ ok: true });
  }

  if (/^\/(?:summary|thang)(?:@\w+)?$/i.test(rawText)) {
    const summary = await buildMonthlySummary(link.userId);
    await sendTelegramMessage(chatId, summary);
    return NextResponse.json({ ok: true });
  }

  if (/^\/(?:budgets|ngansach)(?:@\w+)?$/i.test(rawText)) {
    const summary = await buildBudgetsSummary(link.userId);
    await sendTelegramMessage(chatId, summary);
    return NextResponse.json({ ok: true });
  }

  // 4. Ghi chi tiêu / thu nhập nhanh (có dấu ! hoặc /ghi ở đầu → ghi thẳng vào Transaction)
  let autoApprove = false;
  let bodyText = rawText;
  if (bodyText.startsWith("!")) {
    autoApprove = true;
    bodyText = bodyText.slice(1).trim();
  } else if (/^\/ghi(?:@\w+)?\s+/i.test(bodyText)) {
    autoApprove = true;
    bodyText = bodyText.replace(/^\/ghi(?:@\w+)?\s+/i, "").trim();
  }

  const msgDate = msg?.date ? new Date(msg.date * 1000) : new Date();
  const ref = msg?.message_id != null ? `tg:${chatId}:${msg.message_id}` : null;
  const parsed = parseInboxMessage(bodyText, { source: "TELEGRAM", now: msgDate, ref });

  if (!parsed) {
    await sendTelegramMessage(
      chatId,
      "❓ Chưa nhận ra số tiền. Thử nhắn dạng: <code>cafe 45k</code>, <code>ăn trưa 65.000</code>, <code>+lương 18tr</code> hoặc gõ /help."
    );
    return NextResponse.json({ ok: true });
  }

  const saved = await enqueueInboxItem(link.userId, {
    source: "TELEGRAM",
    rawText: bodyText,
    amount: parsed.amount,
    type: parsed.type,
    note: parsed.note,
    recordedAt: parsed.recordedAt,
    dedupeKey: parsed.dedupeKey,
    accountHint: parsed.accountHint,
    bankHint: parsed.bankHint,
    autoApprove,
  });

  if (saved.duplicate) {
    await sendTelegramMessage(chatId, "ℹ️ Giao dịch này đã được ghi nhận trước đó.");
    return NextResponse.json({ ok: true });
  }

  const sign = parsed.type === "INCOME" ? "+" : "−";
  const dest = saved.autoApproved ? "✅ Đã ghi thẳng vào <b>Sổ giao dịch</b>" : "📥 Đã đưa vào <b>Hộp thư chờ duyệt</b>";
  await sendTelegramMessage(
    chatId,
    [
      dest,
      `• Số tiền: <b>${sign}${escapeHtml(formatCurrency(parsed.amount))}</b>`,
      `• Nội dung: ${escapeHtml(parsed.note)}`,
      saved.categoryName ? `• Danh mục gợi ý: ${escapeHtml(saved.categoryName)}` : "",
      saved.walletName ? `• Ví: ${escapeHtml(saved.walletName)}` : "",
    ]
      .filter(Boolean)
      .join("\n")
  );

  return NextResponse.json({ ok: true });
}
