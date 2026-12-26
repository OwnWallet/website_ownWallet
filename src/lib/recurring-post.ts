// Ghi nhận một kỳ của khoản định kỳ / gói đăng ký. Server-only — người gọi phải tự xác thực userId và làm mới trang.
import type { z } from "zod";
import { computeNextDate } from "@/lib/cash-flow-dates";
import { formatTransactionNote } from "@/lib/constants";
import { db } from "@/lib/db";
import { subMoney, sumMoney } from "@/lib/money";
import { ActionError, actionErrorMessage } from "@/lib/optimistic-update";
import { createReceivableTx } from "@/lib/receivable-db";
import { advanceBillingDate } from "@/lib/subscriptions";
import { toDate, toInstant } from "@/lib/utils";
import type { CollectCashFlowSchema } from "@/schemas/cash-flow";
import type { MarkSubscriptionPaidInput } from "@/schemas/subscription";

/** Kỳ đã được ghi bởi yêu cầu khác (bấm hai lần, hai tab, cron chạy trùng) */
export const ALREADY_POSTED = "Kỳ này vừa được ghi nhận. Vui lòng tải lại trang.";
const sameDay = (a: unknown, b: Date | undefined) => !b || toDate(a as any).getTime() === b.getTime();

/** Tag ghi vào giao dịch khi đánh dấu "Đã thanh toán" gói đăng ký */
const SUBSCRIPTION_TX_TAG = "Gói đăng ký";

/**
 * Đánh dấu "Đã thanh toán" kỳ hiện tại: tạo giao dịch CHI (số dư ví tự tính lại qua Transaction,
 * KHÔNG sửa Wallet.balance) và dời hạn trả sang kỳ kế tiếp.
 * Chống bấm 2 lần: chỉ cập nhật khi nextBillingDate vẫn là giá trị vừa đọc.
 */
export async function postSubscriptionPayment(
  userId: string,
  data: MarkSubscriptionPaidInput,
  /** Chỉ ghi khi kỳ hiện tại vẫn đúng ngày này; thiếu thì ghi kỳ hiện tại, dù là kỳ nào */
  expectedDue?: Date
): Promise<{ error: string } | { success: true; name: string; amount: number; walletName: string; nextBillingDate: string }> {
  const sub = await db.orm.public.Subscription.where({ id: data.subscriptionId, userId }).first();
  if (!sub) return { error: "Không tìm thấy gói đăng ký" };
  if (!sameDay(sub.nextBillingDate, expectedDue)) return { error: ALREADY_POSTED };
  if (sub.status === "CANCELLED" || sub.status === "PAUSED") {
    return { error: "Gói đang tạm dừng / đã hủy — hãy kích hoạt lại trước khi ghi nhận thanh toán" };
  }

  const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
  if (!wallet) return { error: "Không tìm thấy ví / thẻ thanh toán" };

  let categoryId = data.categoryId ?? sub.categoryId ?? null;
  if (categoryId) {
    const cat = await db.orm.public.Category.select("id").where({ id: categoryId, userId }).first();
    if (!cat) categoryId = null;
  }

  const nextDate = advanceBillingDate(toDate(sub.nextBillingDate), sub.billingCycle as any, sub.billingDay);
  const amount = Math.round(data.actualAmountVnd);
  const original =
    sub.currency === "USD" ? ` (${Number(sub.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} USD)` : "";

  try {
    await db.transaction(async (tx: any) => {
      const claimed = await tx.orm.public.Subscription
        .where({ id: sub.id, userId, status: sub.status, nextBillingDate: sub.nextBillingDate })
        .updateAndCount({
          nextBillingDate: toInstant(nextDate),
          lastPaidAt: toInstant(data.paidDate),
          ...(data.convertTrialToActive && sub.status === "TRIAL" ? { status: "ACTIVE" } : {}),
        });
      if (!claimed) throw new ActionError(ALREADY_POSTED);

      let resolvedCategoryId = categoryId;
      if (!resolvedCategoryId) {
        const existingCat = await tx.orm.public.Category.select("id").where({ userId, name: "Hóa đơn" }).first();
        if (existingCat) {
          resolvedCategoryId = existingCat.id;
        } else {
          const anyExpense = await tx.orm.public.Category.select("id").where({ userId, type: "EXPENSE" }).first();
          resolvedCategoryId = anyExpense?.id ?? null;
        }
        if (!resolvedCategoryId) {
          const created = await tx.orm.public.Category.create({
            name: "Hóa đơn",
            type: "EXPENSE",
            color: "#be123c",
            icon: "🧾",
            userId,
          });
          resolvedCategoryId = created.id;
        }
      }

      // Gói dùng chung: chỉ phần của mình là chi tiêu, phần của từng người thành nợ phải thu
      const members = (await tx.orm.public.SubscriptionMember.where({ subscriptionId: sub.id }).all()) as any[];
      const shared = sumMoney(members.map((m) => Number(m.shareAmount)));
      if (shared > amount) throw new ActionError("Tổng phần của người dùng chung lớn hơn số tiền đã trả. Hãy sửa lại phần chia của gói.");
      const splitGroupId = members.length > 0 ? crypto.randomUUID() : null;
      for (const m of members) {
        await createReceivableTx(tx, {
          userId,
          amount: Number(m.shareAmount),
          person: m.person,
          description: `Trả hộ gói ${sub.name}`,
          walletId: wallet.id,
          recordedAt: toInstant(data.paidDate),
          splitGroupId,
          mergeOpen: true,
        });
      }

      const own = subMoney(amount, shared);
      if (own > 0) await tx.orm.public.Transaction.create({
        splitGroupId,
        amount: String(own),
        type: "EXPENSE",
        note: formatTransactionNote({
          tag: SUBSCRIPTION_TX_TAG,
          description: data.note?.trim() || `Thanh toán gói ${sub.name}${original}`,
        }),
        recordedAt: toInstant(data.paidDate),
        walletId: wallet.id,
        categoryId: resolvedCategoryId,
        userId,
      });
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  return {
    success: true as const,
    name: sub.name,
    amount,
    walletName: wallet.name,
    nextBillingDate: nextDate.toISOString(),
  };
}

/** Ghi nhận một kỳ thu nhập / hóa đơn định kỳ và dời sang kỳ sau */
export async function postCashFlow(userId: string, data: z.output<typeof CollectCashFlowSchema>, expectedDue?: Date): Promise<
  | { error: string }
  | { success: true; isBill: boolean; sourceName: string; actualAmount: number; walletName: string; nextExpectedDate: string; isCompleted: boolean }
> {
  const source = await db.orm.public.CashFlowSource.where({ id: data.sourceId, userId }).first();
  if (!source) return { error: "Không tìm thấy nguồn dòng tiền" };
  if (!sameDay(source.nextExpectedDate, expectedDue)) return { error: ALREADY_POSTED };

  // Khoản một lần đã ghi nhận sẽ bị tắt — không cho ghi nhận lại
  if (source.frequency === "ONE_TIME" && !source.isActive) {
    if (expectedDue) return { error: ALREADY_POSTED };
    return { error: "Khoản một lần này đã được ghi nhận hoặc đang tạm dừng." };
  }

  const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
  if (!wallet) return { error: "Không tìm thấy ví nhận tiền" };

  const actualAmount = data.actualAmount;
  const receivedDate = data.receivedDate;

  // Kiểm tra nguồn dòng tiền là Thu nhập định kỳ hay Hóa đơn chi tiêu định kỳ ([BILL])
  const linkedCat = source.categoryId
    ? await db.orm.public.Category.where({ id: source.categoryId, userId }).first()
    : null;
  const isBill = Boolean(
    (typeof source.note === "string" && source.note.startsWith("[BILL]")) ||
      linkedCat?.type === "EXPENSE"
  );
  const targetTxType = isBill ? "EXPENSE" : "INCOME";

  // Tìm danh mục tương ứng
  let categoryId = source.categoryId;
  if (!categoryId) {
    const cat = await db.orm.public.Category
      .where({ userId, type: targetTxType })
      .first();
    if (cat) categoryId = cat.id;
  }

  // Tính ngày nhận tiếp theo
  const currentExpected = toDate(source.nextExpectedDate);
  const { nextDate, isCompleted } = computeNextDate(
    currentExpected,
    source.frequency as any,
    source.dayOfMonth
  );

  try {
    await db.transaction(async (tx: any) => {
      // 0. "Chiếm" kỳ này trước: chỉ cập nhật nếu ngày dự kiến vẫn là ngày vừa đọc.
      // Bấm "Đã nhận" 2 lần → lần 2 không khớp → hủy, không tạo giao dịch trùng.
      // (Khoản ONE_TIME không đổi ngày mà chỉ tắt isActive → phải so sánh cả isActive.)
      const claimed = await tx.orm.public.CashFlowSource
        .where({ id: source.id, userId, isActive: source.isActive, nextExpectedDate: source.nextExpectedDate })
        .updateAndCount(isCompleted ? { isActive: false } : { nextExpectedDate: toInstant(nextDate) });
      if (!claimed) {
        throw new ActionError(ALREADY_POSTED);
      }

      // 1. Luôn tạo Transaction INCOME/EXPENSE (currentBalance của ví tự tính qua bảng Transaction).
      // KHÔNG sửa trực tiếp Wallet.balance — đó là số dư đầu kỳ; sửa sẽ làm lệch số dư lũy kế lịch sử.
      let resolvedCategoryId = categoryId;
      if (!resolvedCategoryId) {
        const created = await tx.orm.public.Category.create({
          name: isBill ? "Hóa đơn định kỳ" : "Thu nhập định kỳ",
          type: targetTxType,
          color: isBill ? "#be123c" : "#047857",
          icon: isBill ? "🧾" : "💰",
          userId,
        });
        resolvedCategoryId = created.id;
      }

      await tx.orm.public.Transaction.create({
        amount: String(actualAmount),
        type: targetTxType,
        note:
          data.note?.trim() ||
          (isBill ? `Thanh toán hóa đơn định kỳ: ${source.name}` : `Thu từ dòng tiền: ${source.name}`),
        recordedAt: toInstant(receivedDate),
        walletId: wallet.id,
        categoryId: resolvedCategoryId,
        userId,
      });

      // (Ngày dự kiến kế tiếp / tạm dừng ONE_TIME đã được cập nhật ở bước 0)
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  return {
    success: true as const,
    isBill,
    sourceName: source.name,
    actualAmount,
    walletName: wallet.name,
    nextExpectedDate: nextDate.toISOString(),
    isCompleted,
  };
}
