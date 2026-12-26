"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { isDebtCategory } from "@/lib/debt-sync";
import { isTransfer, TRANSFER_CATEGORY_NAME } from "@/lib/finance";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";

const FieldSchema = z.enum(["categoryId", "walletId"]);
const IdSchema = z.string().min(1).max(100);
const IdsSchema = z.array(IdSchema).min(1).max(2000);
const UndoSchema = z.object({
  field: FieldSchema,
  /** Giá trị đã đặt khi sửa hàng loạt; giao dịch nào đã bị sửa tiếp sau đó thì bỏ qua */
  applied: IdSchema.nullable(),
  groups: z.array(z.object({ value: IdSchema.nullable(), ids: IdsSchema })).max(500),
});
export type BulkEditUndo = z.infer<typeof UndoSchema>;
export type BulkEditResult = { error: string } | { count: number; skipped: number; undo: BulkEditUndo };

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

function revalidateAll() {
  for (const path of ["/dashboard", "/transactions", "/wallets", "/reports", "/budget"]) revalidatePath(path);
}

/** Đổi danh mục hoặc ví của nhiều giao dịch. Bỏ qua giao dịch mà việc đổi sẽ làm sai chuyển khoản, sổ nợ hay trả góp. */
export async function bulkEditTransactions(ids: string[], field: "categoryId" | "walletId", value: string | null): Promise<BulkEditResult> {
  const userId = await getUserId();
  const input = z.object({ ids: IdsSchema, field: FieldSchema, value: IdSchema.nullable() }).safeParse({ ids, field, value });
  if (!input.success) return { error: "Dữ liệu không hợp lệ" };
  if (field === "categoryId" && !value) return { error: "Chọn danh mục" };

  const previous = new Map<string | null, string[]>();
  let count = 0;
  try {
    await db.transaction(async (t: any) => {
      const category = field === "categoryId" ? await t.orm.public.Category.where({ id: value, userId }).first() : null;
      if (field === "categoryId") {
        if (!category) throw new ActionError("Danh mục không tồn tại");
        if (isDebtCategory(category) || category.name === TRANSFER_CATEGORY_NAME) {
          throw new ActionError("Không thể chuyển hàng loạt sang danh mục nợ hoặc chuyển khoản");
        }
      } else if (value && !(await t.orm.public.Wallet.select("id").where({ id: value, userId }).first())) {
        throw new ActionError("Ví không tồn tại");
      }

      const installments =
        field === "walletId"
          ? ((await t.orm.public.CardInstallment.select("transactionId", "feeTransactionId").where({ userId }).all()) as any[])
          : [];
      const inInstallment = new Set(installments.flatMap((i) => [i.transactionId, i.feeTransactionId]).filter(Boolean));

      for (const id of [...new Set(ids)].sort()) {
        const tx = await lockOwnedRow<any>(t.orm.public.Transaction, id, userId);
        if (!tx || tx[field] === value || isTransfer(tx) || tx.transferGroupId) continue;
        if (field === "walletId" && inInstallment.has(id)) continue;
        if (field === "categoryId") {
          if ((category.type === "INCOME" || category.type === "EXPENSE") && category.type !== tx.type) continue;
          const current = await t.orm.public.Category.where({ id: tx.categoryId, userId }).first();
          if (isDebtCategory(current)) continue;
        }
        await t.orm.public.Transaction.where({ id, userId }).update({ [field]: value });
        const old = tx[field] ?? null;
        previous.set(old, [...(previous.get(old) ?? []), id]);
        count++;
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể sửa giao dịch") };
  }
  revalidateAll();
  return {
    count,
    skipped: new Set(ids).size - count,
    undo: { field, applied: value, groups: [...previous].map(([old, list]) => ({ value: old, ids: list })) },
  };
}

export async function undoBulkEdit(undo: BulkEditUndo): Promise<{ error: string } | { count: number }> {
  const userId = await getUserId();
  const input = UndoSchema.safeParse(undo);
  if (!input.success) return { error: "Dữ liệu không hợp lệ" };
  const { field, applied, groups } = input.data;

  let count = 0;
  try {
    await db.transaction(async (t: any) => {
      for (const group of groups) {
        const model = field === "categoryId" ? t.orm.public.Category : t.orm.public.Wallet;
        if (group.value === null ? field === "categoryId" : !(await model.select("id").where({ id: group.value, userId }).first())) {
          throw new ActionError(field === "categoryId" ? "Danh mục cũ không còn" : "Ví cũ không còn");
        }
        for (const id of group.ids) {
          count += await t.orm.public.Transaction.where({ id, userId, [field]: applied }).updateAndCount({ [field]: group.value });
        }
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể hoàn tác") };
  }
  revalidateAll();
  return { count };
}
