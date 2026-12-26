"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getWalletsForUser } from "@/lib/wallets-db";
import { z } from "zod";
import { toInstant } from "@/lib/utils";
import { TRANSFER_CATEGORY_NAME } from "@/lib/finance";
import { getWalletKind } from "@/lib/credit-card";
import { CURRENCIES, isForeign } from "@/lib/currency";
import { ActionError, actionErrorMessage, lockUser } from "@/lib/optimistic-update";
import { getOrCreateTransferCategory } from "@/lib/transfer-category";

/** "" / null / undefined → undefined, để các trường số tùy chọn từ FormData không bị ép thành 0. */
const emptyToUndefined = (v: unknown) => (v === "" || v === null || v === undefined ? undefined : v);

const WalletSchema = z
  .object({
    name: z.string().min(1, "Tên tài khoản không được để trống").max(50),
    type: z.enum(["BANK", "CASH", "CREDIT"]).default("BANK"),
    bankName: z.string().max(50).optional().nullable(),
    accountNumber: z.string().max(50).optional().nullable(),
    balance: z.coerce.number().default(0),
    currency: z.enum(CURRENCIES).default("VND"),
    /** Số dư ban đầu theo ngoại tệ; balance là số quy đổi ra đồng */
    openingOriginal: z.preprocess(emptyToUndefined, z.coerce.number().optional()),
    // Thẻ tín dụng: nhập dư nợ hiện tại (số dương) thay cho số dư ban đầu.
    openingDebt: z.preprocess(emptyToUndefined, z.coerce.number().min(0, "Dư nợ không hợp lệ").optional()),
    creditLimit: z.preprocess(emptyToUndefined, z.coerce.number().min(0, "Hạn mức không hợp lệ").optional()),
    statementDay: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1, "Ngày chốt sao kê từ 1 - 31").max(31, "Ngày chốt sao kê từ 1 - 31").optional()
    ),
    paymentDueDay: z.preprocess(
      emptyToUndefined,
      z.coerce.number().int().min(1, "Ngày đến hạn từ 1 - 31").max(31, "Ngày đến hạn từ 1 - 31").optional()
    ),
    color: z.string().default("#7c3aed"),
    icon: z.string().default("Landmark"),
    isDefault: z.coerce.boolean().default(false),
  })
  .superRefine((d, ctx) => {
    if (d.type !== "CREDIT") return;
    if (!d.creditLimit || d.creditLimit <= 0) {
      ctx.addIssue({ code: "custom", path: ["creditLimit"], message: "Vui lòng nhập hạn mức tín dụng" });
    }
    if (!d.statementDay) {
      ctx.addIssue({ code: "custom", path: ["statementDay"], message: "Vui lòng nhập ngày chốt sao kê" });
    }
  });

type WalletInput = z.infer<typeof WalletSchema>;

/** Chuẩn hóa dữ liệu ghi DB theo loại ví (xóa trường thẻ ở ví thường, lưu dư nợ thẻ dưới dạng số dư âm). */
function toWalletRecord(data: WalletInput) {
  const isCredit = data.type === "CREDIT";
  const balance = isCredit ? -(data.openingDebt ?? Math.max(0, -data.balance)) : data.balance;
  return {
    name: data.name,
    type: data.type,
    bankName: data.type === "CASH" ? "CASH" : data.bankName || null,
    accountNumber: data.type === "CASH" ? null : data.accountNumber || null,
    balance: String(balance),
    currency: isCredit ? "VND" : data.currency,
    openingOriginal: !isCredit && isForeign(data.currency) && data.openingOriginal !== undefined ? String(data.openingOriginal) : null,
    creditLimit: isCredit && data.creditLimit ? String(data.creditLimit) : null,
    statementDay: isCredit ? data.statementDay ?? null : null,
    paymentDueDay: isCredit ? data.paymentDueDay ?? null : null,
    color: data.color,
    icon: isCredit ? "CreditCard" : data.icon,
    isDefault: data.isDefault,
  };
}

function firstFieldError(error: z.ZodError): string {
  const fieldErrors = Object.values(error.flatten().fieldErrors) as (string[] | undefined)[];
  return fieldErrors.find((e) => e && e.length)?.[0] || "Vui lòng kiểm tra lại thông tin";
}

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}


export async function getWallets() {
  const userId = await getUserId();
  return getWalletsForUser(userId);
}

export async function createWallet(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = WalletSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors, message: firstFieldError(parsed.error) };
  }

  const data = parsed.data;

  await db.transaction(async (tx: any) => {
    // Đánh dấu mặc định → bỏ mặc định của các ví khác trong cùng transaction (luôn chỉ có tối đa 1 ví mặc định)
    if (data.isDefault) {
      await lockUser(tx, userId);
      await tx.orm.public.Wallet.where({ userId, isDefault: true }).updateAndCount({ isDefault: false });
    }
    await tx.orm.public.Wallet.create({ ...toWalletRecord(data), userId });
  });

  // Wallet balances feed every finance page (dashboard, reports, budget, income...).
  revalidatePath("/", "layout");
  return { success: true };
}

export async function updateWallet(id: string, formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = WalletSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors, message: firstFieldError(parsed.error) };
  }

  const data = parsed.data;

  try {
    await db.transaction(async (tx: any) => {
      if (data.isDefault) {
        await lockUser(tx, userId);
        await tx.orm.public.Wallet.where({ userId, isDefault: true }).updateAndCount({ isDefault: false });
      }
      const count = await tx.orm.public.Wallet.where({ id, userId }).updateAndCount(toWalletRecord(data));
      // Ném lỗi để rollback — không làm mất ví mặc định cũ khi id không hợp lệ
      if (count === 0) throw new ActionError("Không tìm thấy ví");
    });
  } catch (err) {
    const message = actionErrorMessage(err);
    return { error: message, message };
  }

  // Wallet balances feed every finance page (dashboard, reports, budget, income...).
  revalidatePath("/", "layout");
  return { success: true };
}

export async function deleteWallet(id: string) {
  const userId = await getUserId();

  await db.transaction(async (tx: any) => {
    // Đặt walletId của các giao dịch liên quan về null trước khi xóa — 1 câu UPDATE thay vì từng dòng
    await tx.orm.public.Transaction.where({ userId, walletId: id }).updateAll({ walletId: null });

    // Đặt walletId của các nguồn dòng tiền định kỳ về null để tránh lỗi Foreign Key
    await tx.orm.public.CashFlowSource.where({ userId, walletId: id }).updateAll({ walletId: null });

    await tx.orm.public.Wallet.where({ id, userId }).delete();
  });

  // Wallet balances feed every finance page (dashboard, reports, budget, income...).
  revalidatePath("/", "layout");
  return { success: true };
}

export async function reassignTransactions(fromWalletId: string | "UNASSIGNED", toWalletId: string) {
  const userId = await getUserId();

  // Kiểm tra quyền sở hữu ví đích để chống IDOR
  const targetWallet = await db.orm.public.Wallet.where({ id: toWalletId, userId }).first();
  if (!targetWallet) {
    return { error: "Ví đích không tồn tại hoặc không thuộc quyền sở hữu" };
  }

  // 1 câu UPDATE cho toàn bộ (trước đây đọc hết rồi cập nhật từng dòng, ngoài transaction)
  await db.orm.public.Transaction
    .where({ userId, walletId: fromWalletId === "UNASSIGNED" ? null : fromWalletId })
    .updateAll({ walletId: toWalletId });

  // Wallet balances feed every finance page (dashboard, reports, budget, income...).
  revalidatePath("/", "layout");
  return { success: true };
}

const TransferSchema = z.object({
  fromWalletId: z.string().min(1, "Vui lòng chọn ví nguồn"),
  toWalletId: z.string().min(1, "Vui lòng chọn ví đích"),
  amount: z.coerce.number().positive("Số tiền chuyển phải lớn hơn 0"),
  fee: z.coerce.number().min(0, "Phí chuyển không hợp lệ").default(0),
  /** Số tiền theo đồng tiền của ví ngoại tệ (khi đúng một trong hai ví là ngoại tệ) */
  originalAmount: z.preprocess(emptyToUndefined, z.coerce.number().positive("Số tiền ngoại tệ không hợp lệ").optional()),
  note: z.string().max(300).optional(),
  recordedAt: z.coerce.date().default(() => new Date()),
});

type TransferInput = z.infer<typeof TransferSchema>;
type TransferMode = "TRANSFER" | "CARD_PAYMENT";

/** Danh mục chi tiêu thường để ghi nhận phí (không dùng danh mục chuyển khoản vì bị loại khỏi tổng chi). */
async function getFeeExpenseCategory(tx: any, userId: string, fallback: any) {
  const expenseCats = (await tx.orm.public.Category
    .where({ userId, type: "EXPENSE" })
    .orderBy((c: any) => c.createdAt.asc())
    .all()) as any[];
  return (
    expenseCats.find((c) => c.name === "Chi tiêu khác") ??
    expenseCats.find((c) => c.name !== TRANSFER_CATEGORY_NAME) ??
    fallback
  );
}

/**
 * Lõi chuyển tiền nội bộ: tạo cặp giao dịch [TRANSFER] (bị loại khỏi tổng thu/chi)
 * và một giao dịch phí thực tế nếu có. Dùng chung cho chuyển ví và thanh toán thẻ tín dụng.
 */
async function performTransfer(userId: string, input: TransferInput, mode: TransferMode) {
  const { fromWalletId, toWalletId, amount, fee, note, recordedAt } = input;
  if (fromWalletId === toWalletId) {
    return { error: "Ví nguồn và ví đích không được trùng nhau" };
  }

  const [fromWallet, toWallet] = await Promise.all([
    db.orm.public.Wallet.where({ id: fromWalletId, userId }).first(),
    db.orm.public.Wallet.where({ id: toWalletId, userId }).first(),
  ]);

  if (!fromWallet || !toWallet) {
    return { error: "Không tìm thấy ví nguồn hoặc ví đích hợp lệ" };
  }

  if (mode === "CARD_PAYMENT") {
    if (getWalletKind(toWallet) !== "CREDIT") {
      return { error: "Tài khoản nhận thanh toán phải là thẻ tín dụng" };
    }
    if (getWalletKind(fromWallet) === "CREDIT") {
      return { error: "Không thể thanh toán thẻ tín dụng bằng một thẻ tín dụng khác" };
    }
  }

  const recordedInstant = toInstant(recordedAt);
  const foreignLegs = [fromWallet, toWallet].filter((w) => isForeign(w.currency));
  const originalOf = (wallet: { id: string; currency: string }) =>
    foreignLegs.length === 1 && foreignLegs[0].id === wallet.id && input.originalAmount
      ? { originalAmount: String(input.originalAmount), originalCurrency: wallet.currency }
      : {};
  const customNote = note?.trim() ? ` - ${note.trim()}` : "";
  const outNote =
    mode === "CARD_PAYMENT"
      ? `[TRANSFER] Thanh toán thẻ tín dụng ${toWallet.name}${customNote}`
      : `[TRANSFER] Chuyển tiền sang ${toWallet.name}${customNote}`;
  const inNote =
    mode === "CARD_PAYMENT"
      ? `[TRANSFER] Nhận thanh toán thẻ từ ${fromWallet.name}${customNote}`
      : `[TRANSFER] Nhận tiền từ ${fromWallet.name}${customNote}`;

  await db.transaction(async (tx: any) => {
    // Dedicated "Chuyển khoản nội bộ" categories (one per type) so transfers never
    // land in a real spending/income category (e.g. "Ăn uống") and skew budgets.
    const transferOutCat = await getOrCreateTransferCategory(tx, userId, "EXPENSE");
    const transferInCat = await getOrCreateTransferCategory(tx, userId, "INCOME");

    // Hai vế dùng chung mã nhóm để sửa/xóa luôn đi theo cặp
    const transferGroupId = crypto.randomUUID();

    // 1. Ghi giảm Ví nguồn (EXPENSE)
    await tx.orm.public.Transaction.create({
      amount: String(amount),
      type: "EXPENSE",
      categoryId: transferOutCat.id,
      note: outNote,
      transferGroupId,
      walletId: fromWallet.id,
      ...originalOf(fromWallet),
      userId,
      recordedAt: recordedInstant,
    });

    // 2. Ghi tăng Ví đích (INCOME) — với thẻ tín dụng: giảm dư nợ
    await tx.orm.public.Transaction.create({
      amount: String(amount),
      type: "INCOME",
      categoryId: transferInCat.id,
      note: inNote,
      transferGroupId,
      walletId: toWallet.id,
      ...originalOf(toWallet),
      userId,
      recordedAt: recordedInstant,
    });

    // 3. Nếu có phí chuyển khoản, ghi 1 khoản chi phí thực tế ở Ví nguồn
    if (fee > 0) {
      // The fee is real spending: book it under a regular EXPENSE category
      // (not the transfer one, which is excluded from totals).
      const feeCat = await getFeeExpenseCategory(tx, userId, transferOutCat);
      await tx.orm.public.Transaction.create({
        amount: String(fee),
        type: "EXPENSE",
        categoryId: feeCat.id,
        note:
          mode === "CARD_PAYMENT"
            ? `Phí thanh toán thẻ ${toWallet.name} từ ${fromWallet.name}`
            : `Phí chuyển khoản từ ${fromWallet.name} sang ${toWallet.name}`,
        walletId: fromWallet.id,
        userId,
        recordedAt: recordedInstant,
      });
    }
  });

  // Wallet balances feed every finance page (dashboard, reports, budget, income...).
  revalidatePath("/", "layout");
  return {
    success: true as const,
    fromName: fromWallet.name,
    toName: toWallet.name,
    amount,
    fee,
  };
}

export async function transferBetweenWallets(formData: FormData) {
  const userId = await getUserId();
  const parsed = TransferSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors)[0]?.[0];
    return { error: firstErr || "Dữ liệu chuyển khoản không hợp lệ" };
  }
  return performTransfer(userId, parsed.data, "TRANSFER");
}

/**
 * Thanh toán dư nợ thẻ tín dụng từ một tài khoản ngân hàng / ví tiền mặt.
 * Ghi như chuyển khoản nội bộ nên không bị tính là chi tiêu (khoản chi đã được tính lúc quẹt thẻ).
 */
export async function payCreditCard(formData: FormData) {
  const userId = await getUserId();
  const parsed = TransferSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    const firstErr = Object.values(parsed.error.flatten().fieldErrors)[0]?.[0];
    return { error: firstErr || "Dữ liệu thanh toán không hợp lệ" };
  }
  return performTransfer(userId, parsed.data, "CARD_PAYMENT");
}
