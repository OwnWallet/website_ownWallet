"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { TransactionSchema } from "@/schemas/transaction";
import { toInstant } from "@/lib/utils";
import { isDebtCategory, analyzeDebtTransaction } from "@/lib/debt-sync";
import { formatTransactionNote } from "@/lib/constants";
import { applyDebtSync, reverseDebtLogsForTx, updateDebtLogsForTxEdit } from "@/lib/debt-sync-db";
import { isTransfer, findTransferCounterpart, TRANSFER_PREFIX } from "@/lib/finance";
import { addMoney } from "@/lib/money";
import { updateWithRetry, ActionError, actionErrorMessage } from "@/lib/optimistic-update";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

const DEBT_SYNCED_MARK = "[Đã vào sổ nợ]";

/** Cộng/trừ Goal.savedAmount an toàn khi có request đồng thời; không để âm */
async function adjustGoalSaved(t: any, goalId: string, userId: string, delta: number) {
  await updateWithRetry(t.orm.public.Goal, { id: goalId, userId }, "savedAmount", (g: any) => ({
    savedAmount: String(Math.max(0, addMoney(g.savedAmount ?? 0, delta))),
  }));
}

/**
 * Vế đối ứng của giao dịch chuyển khoản nội bộ (cùng thời điểm, cùng số tiền, ngược chiều, khác ví).
 * null nếu không phải chuyển khoản hoặc là chuyển khoản một vế (VD import sao kê).
 */
async function findCounterpartTx(t: any, tx: any, userId: string): Promise<any | null> {
  if (!isTransfer(tx) || !tx.recordedAt) return null;
  const candidates = (await t.orm.public.Transaction
    .where({ userId })
    .where((r: any) => r.recordedAt.gte(tx.recordedAt))
    .where((r: any) => r.recordedAt.lte(tx.recordedAt))
    .all()) as any[];
  return findTransferCounterpart(tx, candidates);
}

/** Xóa 1 giao dịch kèm các hiệu ứng phụ (mục tiêu, sổ nợ, trả góp thẻ) — dùng trong transaction */
async function deleteTxWithEffects(t: any, tx: any, userId: string) {
  // Giao dịch gốc đã chuyển đổi trả góp: xóa sẽ làm sai sao kê thẻ (gốc trả góp vẫn được tính)
  const installment = await t.orm.public.CardInstallment.where({ userId, transactionId: tx.id }).first();
  if (installment) {
    throw new ActionError(
      `Giao dịch này đã được chuyển đổi trả góp ("${installment.name}"). Hãy xóa khoản trả góp ở trang Ví trước.`
    );
  }
  // Giao dịch phí chuyển đổi: gỡ liên kết để khoản trả góp không trỏ tới giao dịch đã xóa
  const feeOf = await t.orm.public.CardInstallment.where({ userId, feeTransactionId: tx.id }).first();
  if (feeOf) {
    await t.orm.public.CardInstallment.where({ id: feeOf.id, userId }).update({ feeTransactionId: null });
  }

  await t.orm.public.Transaction.where({ id: tx.id, userId }).delete();
  if (tx.goalId) await adjustGoalSaved(t, tx.goalId, userId, -Number(tx.amount));
  await reverseDebtLogsForTx(t, tx.id, userId);
}

function revalidateAll() {
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/wallets");
  revalidatePath("/reports");
  revalidatePath("/debts");
  revalidatePath("/goals");
  revalidatePath("/income");
}

export async function createTransaction(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = TransactionSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const data = parsed.data;
  const debtPerson = data.debtPerson?.toString()?.trim() || "";
  const syncToDebt = data.syncToDebt === true;

  // Xác thực quyền sở hữu danh mục
  const category = await db.orm.public.Category.where({ id: data.categoryId, userId }).first();
  if (!category) {
    return { error: { categoryId: ["Danh mục không tồn tại hoặc không thuộc quyền sở hữu"] } };
  }

  // Đóng gói ghi chú chuẩn hóa (tag riêng, mô tả riêng, người nợ riêng)
  const note = formatTransactionNote({
    tag: data.tag,
    description: data.description || data.note,
    debtPerson: isDebtCategory(category) && debtPerson ? debtPerson : null,
  });

  // Xác thực quyền sở hữu ví (nếu có chọn ví)
  if (data.walletId) {
    const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
    if (!wallet) {
      return { error: { walletId: ["Ví không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
  }

  // Xác thực quyền sở hữu mục tiêu (nếu có chọn mục tiêu)
  if (data.goalId) {
    const goal = await db.orm.public.Goal.where({ id: data.goalId, userId }).first();
    if (!goal) {
      return { error: { goalId: ["Mục tiêu không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
  }

  const willSyncDebt = isDebtCategory(category) && syncToDebt && !!debtPerson;
  const debtMode = data.debtMode === "MERGE" ? "MERGE" : "NEW";

  // Gộp nợ là tùy chọn → nếu chọn gộp thì bắt buộc chọn khoản nợ đích
  if (willSyncDebt && debtMode === "MERGE") {
    if (!data.targetDebtId) {
      return { error: { targetDebtId: ["Vui lòng chọn khoản nợ cần gộp"] } };
    }
    const target = await db.orm.public.Debt.where({ id: data.targetDebtId, userId }).first();
    if (!target) {
      return { error: { targetDebtId: ["Khoản nợ cần gộp không tồn tại"] } };
    }
  }

  try {
    await db.transaction(async (tx: any) => {
      const finalNote = willSyncDebt ? (note ? `${note} ${DEBT_SYNCED_MARK}` : DEBT_SYNCED_MARK) : note;

      const createdTx = await tx.orm.public.Transaction.create({
        amount: String(data.amount),
        type: data.type,
        categoryId: data.categoryId,
        note: finalNote,
        evidenceUrl: data.evidenceUrl || null,
        recordedAt: toInstant(data.recordedAt),
        goalId: data.goalId || null,
        walletId: data.walletId || null,
        userId,
      });

      // Nếu liên kết Goal → tăng savedAmount
      if (data.goalId) {
        const goal = await tx.orm.public.Goal.where({ id: data.goalId, userId }).first();
        if (goal) {
          await tx.orm.public.Goal
            .where({ id: data.goalId, userId })
            .update({ savedAmount: String(Number(goal.savedAmount) + Number(data.amount)) });
        }
      }

      // Đồng bộ sang Sổ nợ: lịch sử ghi vào DebtLog với ngày giao dịch thực tế
      if (willSyncDebt) {
        const analysis = analyzeDebtTransaction(category, data.type, note);
        await applyDebtSync(tx, {
          userId,
          txId: createdTx.id,
          amount: Number(data.amount),
          recordedAt: data.recordedAt,
          direction: analysis.direction,
          isRepayment: analysis.isRepayment,
          person: debtPerson,
          mode: debtMode,
          targetDebtId: data.targetDebtId ?? null,
        });
      }
    });
  } catch (err: any) {
    return { error: err?.message || "Không thể lưu giao dịch" };
  }

  revalidateAll();
  return { success: true };
}

export async function updateTransaction(id: string, formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = TransactionSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const data = parsed.data;

  // Kiểm tra giao dịch tồn tại và thuộc quyền sở hữu của user
  const existingTx = await db.orm.public.Transaction.where({ id, userId }).first();
  if (!existingTx) {
    return { error: "Không tìm thấy giao dịch" };
  }

  // Xác thực quyền sở hữu danh mục
  const category = await db.orm.public.Category.where({ id: data.categoryId, userId }).first();
  if (!category) {
    return { error: { categoryId: ["Danh mục không tồn tại hoặc không thuộc quyền sở hữu"] } };
  }

  const debtPerson = data.debtPerson?.toString()?.trim() || "";
  const note = formatTransactionNote({
    tag: data.tag,
    description: data.description || data.note,
    debtPerson: isDebtCategory(category) && debtPerson ? debtPerson : null,
  });

  // Xác thực quyền sở hữu ví (nếu có chọn ví)
  if (data.walletId) {
    const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
    if (!wallet) {
      return { error: { walletId: ["Ví không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
  }

  // Xác thực quyền sở hữu mục tiêu (nếu có chọn mục tiêu)
  if (data.goalId) {
    const goal = await db.orm.public.Goal.where({ id: data.goalId, userId }).first();
    if (!goal) {
      return { error: { goalId: ["Mục tiêu không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
  }

  // Chuyển khoản nội bộ: giữ 2 vế khớp nhau
  const existingIsTransfer = isTransfer(existingTx);
  const counterpart = existingIsTransfer ? await findCounterpartTx(db, existingTx, userId) : null;
  if (existingIsTransfer && data.type !== existingTx.type) {
    return { error: "Không thể đổi loại thu/chi của giao dịch chuyển khoản nội bộ. Hãy xóa và tạo lại giao dịch chuyển tiền." };
  }
  if (counterpart && (data.walletId || null) !== (existingTx.walletId || null)) {
    return { error: "Không thể đổi ví của giao dịch chuyển khoản nội bộ. Hãy xóa và tạo lại giao dịch chuyển tiền." };
  }

  const oldGoalId = existingTx.goalId || null;
  const newGoalId = data.goalId || null;
  const oldAmount = Number(existingTx.amount);
  const newAmount = Number(data.amount);
  const wasMarked = String(existingTx.note || "").includes(DEBT_SYNCED_MARK);

  await db.transaction(async (t: any) => {
    // Đồng bộ Sổ nợ khi sửa giao dịch đã liên kết
    const stillDebtLinked = isDebtCategory(category) && existingTx.type === data.type;
    let keepMark = false;
    if (stillDebtLinked) {
      keepMark = await updateDebtLogsForTxEdit(t, id, userId, newAmount, data.recordedAt);
    } else {
      // Đổi sang danh mục không phải nợ hoặc đổi chiều tiền → gỡ khỏi Sổ nợ
      await reverseDebtLogsForTx(t, id, userId);
    }

    const computedNote =
      keepMark || (wasMarked && stillDebtLinked)
        ? note?.includes(DEBT_SYNCED_MARK)
          ? note
          : note
            ? `${note} ${DEBT_SYNCED_MARK}`
            : DEBT_SYNCED_MARK
        : note?.replace(DEBT_SYNCED_MARK, "").trim() || null;
    // Chuyển khoản phải luôn giữ tiền tố [TRANSFER] ở đầu, nếu không sẽ bị tính thành thu/chi thật
    const finalNote =
      existingIsTransfer && !String(computedNote ?? "").startsWith(TRANSFER_PREFIX)
        ? `${TRANSFER_PREFIX} ${computedNote ?? ""}`.trim()
        : computedNote;

    await t.orm.public.Transaction
      .where({ id, userId })
      .update({
        amount: String(data.amount),
        type: data.type,
        categoryId: data.categoryId,
        note: finalNote,
        evidenceUrl: data.evidenceUrl || null,
        recordedAt: toInstant(data.recordedAt),
        goalId: newGoalId,
        walletId: data.walletId || null,
      });

    // Vế đối ứng của chuyển khoản: đồng bộ số tiền & thời điểm để 2 vế luôn khớp
    if (counterpart) {
      await t.orm.public.Transaction
        .where({ id: counterpart.id, userId })
        .update({ amount: String(data.amount), recordedAt: toInstant(data.recordedAt) });
    }

    // Đồng bộ Goal.savedAmount khi thay đổi goalId hoặc thay đổi số tiền (cộng/trừ an toàn đồng thời)
    if (oldGoalId && oldGoalId === newGoalId) {
      if (newAmount !== oldAmount) await adjustGoalSaved(t, newGoalId, userId, newAmount - oldAmount);
    } else {
      if (oldGoalId) await adjustGoalSaved(t, oldGoalId, userId, -oldAmount);
      if (newGoalId) await adjustGoalSaved(t, newGoalId, userId, newAmount);
    }
  });

  revalidateAll();
  return { success: true };
}

export async function deleteTransaction(id: string) {
  const userId = await getUserId();

  const tx = await db.orm.public.Transaction.where({ id, userId }).first();
  if (!tx) return { error: "Không tìm thấy giao dịch" };

  let pairDeleted = false;
  try {
    await db.transaction(async (t: any) => {
      // Chuyển khoản nội bộ: xóa cả vế đối ứng, nếu không tổng tiền giữa các ví sẽ lệch
      const counterpart = await findCounterpartTx(t, tx, userId);
      await deleteTxWithEffects(t, tx, userId);
      if (counterpart) {
        await deleteTxWithEffects(t, counterpart, userId);
        pairDeleted = true;
      }
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidateAll();
  return { success: true, pairDeleted };
}

export async function deleteTransactions(ids: string[]) {
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();

  let count = 0;
  const deleted = new Set<string>();
  try {
    await db.transaction(async (t: any) => {
      for (const id of ids) {
        if (deleted.has(id)) continue;
        const tx = await t.orm.public.Transaction.where({ id, userId }).first();
        if (!tx) continue;

        const counterpart = await findCounterpartTx(t, tx, userId);
        await deleteTxWithEffects(t, tx, userId);
        deleted.add(id);
        count++;

        if (counterpart && !deleted.has(counterpart.id)) {
          await deleteTxWithEffects(t, counterpart, userId);
          deleted.add(counterpart.id);
          count++;
        }
      }
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidateAll();
  return { success: true, count };
}
