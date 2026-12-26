"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { formatTransactionNote, parseTransactionNote } from "@/lib/constants";
import { isDebtCategory } from "@/lib/debt-sync";
import { isTransfer } from "@/lib/finance";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { createReceivableTx } from "@/lib/receivable-db";
import { validateSplit } from "@/lib/split";

const PartsSchema = z
  .array(
    z.object({
      amount: z.coerce.number().positive(),
      categoryId: z.string().max(100),
      note: z.string().trim().max(200),
      /** Trả hộ người này → tạo khoản nợ phải thu, bỏ qua danh mục */
      person: z.string().trim().max(100),
    })
  )
  .min(2)
  .max(20);
export type SplitPart = z.input<typeof PartsSchema>[number];

/** Tách một giao dịch thành nhiều phần cùng ví, cùng thời điểm. Phần đầu giữ nguyên id, ảnh và nhãn của giao dịch gốc. */
export async function splitTransaction(id: string, input: SplitPart[]): Promise<{ error: string } | { count: number }> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) throw new Error("Unauthorized");
  const parsed = PartsSchema.safeParse(input);
  if (!parsed.success) return { error: "Kiểm tra lại số tiền và ghi chú của từng phần" };
  const parts = parsed.data;
  if (parts[0].person) return { error: "Phần đầu tiên phải là chi tiêu của bạn" };

  try {
    await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      const tx = await lockOwnedRow<any>(orm.Transaction, id, userId);
      if (!tx) throw new ActionError("Không tìm thấy giao dịch");
      const invalid = validateSplit(Number(tx.amount), parts.map((p) => p.amount));
      if (invalid) throw new ActionError(invalid);
      if (tx.type !== "EXPENSE" && parts.some((p) => p.person)) throw new ActionError("Chỉ khoản chi mới có phần trả hộ");

      const category = await orm.Category.where({ id: tx.categoryId, userId }).first();
      const linked =
        isTransfer(tx) || tx.transferGroupId || tx.goalId || tx.originalCurrency || isDebtCategory(category) ||
        (await orm.DebtLog.select("id").where({ txId: id }).first()) ||
        (await orm.InvestLog.select("id").where({ txId: id }).first()) ||
        (await orm.CardInstallment.select("id").where({ userId, transactionId: id }).first()) ||
        (await orm.CardInstallment.select("id").where({ userId, feeTransactionId: id }).first());
      if (linked) throw new ActionError("Không tách được giao dịch đang gắn với chuyển khoản, sổ nợ, mục tiêu, đầu tư hoặc trả góp");

      const owned = new Map(((await orm.Category.where({ userId }).all()) as any[]).map((c) => [c.id, c]));
      const splitGroupId = tx.splitGroupId ?? crypto.randomUUID();
      const originalTag = parseTransactionNote(tx.note, category?.name).tag;
      for (const [i, part] of parts.entries()) {
        if (part.person) {
          await createReceivableTx(t, {
            userId, splitGroupId, amount: part.amount, person: part.person, description: part.note,
            walletId: tx.walletId ?? null, recordedAt: tx.recordedAt,
          });
          continue;
        }
        const cat = owned.get(part.categoryId);
        if (!cat || cat.type !== tx.type) throw new ActionError(`Chọn danh mục cho phần ${i + 1}`);
        const note = formatTransactionNote({ tag: cat.id === tx.categoryId ? originalTag : null, description: part.note, debtPerson: null });
        const data = { amount: String(part.amount), categoryId: cat.id, splitGroupId, note };
        if (i === 0) await orm.Transaction.where({ id, userId }).update(data);
        else await orm.Transaction.create({ ...data, userId, type: tx.type, walletId: tx.walletId ?? null, recordedAt: tx.recordedAt });
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể tách giao dịch") };
  }
  for (const path of ["/transactions", "/dashboard", "/debts", "/budget", "/reports"]) revalidatePath(path);
  return { count: parts.length };
}
