"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { TransactionSchema } from "@/schemas/transaction";
import { toInstant } from "@/lib/utils";
import { isDebtCategory, analyzeDebtTransaction } from "@/lib/debt-sync";
import { formatTransactionNote } from "@/lib/constants";
import { applyDebtSync, reverseDebtLogsForTx, updateDebtLogsForTxEdit } from "@/lib/debt-sync-db";
import { isForeign } from "@/lib/currency";
import { instantMs, isTransfer, TRANSFER_PREFIX } from "@/lib/finance";
import { subMoney } from "@/lib/money";
import { lockOwnedRow, ActionError, safeErrorMessage } from "@/lib/optimistic-update";
import { evidenceViewPath } from "@/lib/evidence";
import { deleteEvidence, storeEvidence } from "@/lib/evidence-storage";
import { newTrashBatch, purgeExpiredTrash } from "@/lib/trash";
import { setTransactionTags } from "@/lib/tags-db";
import { adjustGoalSaved, assertNotDepositTx, findCounterpartTx, goalSign, trashTxWithEffects } from "@/lib/tx-effects";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

const DEBT_SYNCED_MARK = "[Đã vào sổ nợ]";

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
  let original: { originalAmount: string | null; originalCurrency: string | null } = { originalAmount: null, originalCurrency: null };
  if (data.walletId) {
    const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
    if (!wallet) {
      return { error: { walletId: ["Ví không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
    if (isForeign(wallet.currency) && data.originalAmount) {
      original = { originalAmount: String(data.originalAmount), originalCurrency: wallet.currency };
    }
  }

  // Xác thực quyền sở hữu mục tiêu (nếu có chọn mục tiêu)
  if (data.goalId) {
    const goal = await db.orm.public.Goal.where({ id: data.goalId, userId }).first();
    if (!goal) {
      return { error: { goalId: ["Mục tiêu không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
    if (data.type !== "EXPENSE") {
      return { error: { goalId: ["Chỉ giao dịch chi (nạp tiền) mới gắn được vào mục tiêu"] } };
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

  let evidenceUrl: string | null = null;
  let createdId = "";
  try {
    // Tải ảnh trước khi mở transaction để không giữ khóa DB trong lúc chờ mạng
    evidenceUrl = await storeEvidence(userId, data.evidenceUrl);
    await db.transaction(async (tx: any) => {
      const finalNote = willSyncDebt ? (note ? `${note} ${DEBT_SYNCED_MARK}` : DEBT_SYNCED_MARK) : note;

      const createdTx = await tx.orm.public.Transaction.create({
        amount: String(data.amount),
        type: data.type,
        categoryId: data.categoryId,
        note: finalNote,
        evidenceUrl,
        recordedAt: toInstant(data.recordedAt),
        goalId: data.goalId || null,
        walletId: data.walletId || null,
        ...original,
        userId,
      });

      createdId = createdTx.id;
      if (data.labels?.length) await setTransactionTags(tx, userId, createdTx.id, data.labels);

      // Nếu liên kết Goal → tăng savedAmount (an toàn khi có request đồng thời)
      if (data.goalId) await adjustGoalSaved(tx, data.goalId, userId, Number(data.amount));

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
  } catch (err) {
    await deleteEvidence(userId, [evidenceUrl]);
    return { error: safeErrorMessage(err, "Không thể lưu giao dịch") };
  }

  revalidateAll();
  return { success: true, id: createdId };
}

export async function updateTransaction(id: string, formData: FormData) {
  const userId = await getUserId();
  // Kiểm tra giao dịch tồn tại và thuộc quyền sở hữu của user
  const current = await db.orm.public.Transaction.select("id", "evidenceUrl").where({ id, userId }).first();
  if (!current) {
    return { error: "Không tìm thấy giao dịch" };
  }

  // Ảnh không đổi (form gửi lại đường dẫn xem ảnh) → giữ nguyên giá trị trong DB.
  // Ảnh mới thì phải qua kiểm tra của TransactionSchema.
  const raw: Record<string, unknown> = Object.fromEntries(formData);
  // (Trang mở từ trước khi deploy có thể còn gửi nguyên giá trị cũ — trùng khớp thì cũng là không đổi.)
  const keepEvidence =
    Boolean(current.evidenceUrl) && (raw.evidenceUrl === evidenceViewPath(id) || raw.evidenceUrl === current.evidenceUrl);
  if (keepEvidence) delete raw.evidenceUrl;

  const parsed = TransactionSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const data = parsed.data;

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
  let original: { originalAmount: string | null; originalCurrency: string | null } = { originalAmount: null, originalCurrency: null };
  if (data.walletId) {
    const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
    if (!wallet) {
      return { error: { walletId: ["Ví không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
    if (isForeign(wallet.currency) && data.originalAmount) {
      original = { originalAmount: String(data.originalAmount), originalCurrency: wallet.currency };
    }
  }

  // Xác thực quyền sở hữu mục tiêu (nếu có chọn mục tiêu)
  if (data.goalId) {
    const goal = await db.orm.public.Goal.where({ id: data.goalId, userId }).first();
    if (!goal) {
      return { error: { goalId: ["Mục tiêu không tồn tại hoặc không thuộc quyền sở hữu"] } };
    }
  }

  let newEvidence: string | null = null;
  let replacedEvidence: string | null = null;
  try {
    if (!keepEvidence) newEvidence = await storeEvidence(userId, data.evidenceUrl);
    await db.transaction(async (t: any) => {
      // Khóa và đọc lại trong transaction: phần chênh lệch mục tiêu / sổ nợ phải tính trên số tiền mới nhất
      const existingTx = await lockOwnedRow<any>(t.orm.public.Transaction, id, userId);
      if (!existingTx) throw new ActionError("Không tìm thấy giao dịch");
      await assertNotDepositTx(t, id, userId);

      // Chuyển khoản nội bộ: giữ 2 vế khớp nhau
      const existingIsTransfer = isTransfer(existingTx);
      const counterpart = existingIsTransfer ? await findCounterpartTx(t, existingTx, userId) : null;
      if (existingIsTransfer && data.type !== existingTx.type) {
        throw new ActionError("Không thể đổi loại thu/chi của giao dịch chuyển khoản nội bộ. Hãy xóa và tạo lại giao dịch chuyển tiền.");
      }
      if (counterpart && (data.walletId || null) !== (existingTx.walletId || null)) {
        throw new ActionError("Không thể đổi ví của giao dịch chuyển khoản nội bộ. Hãy xóa và tạo lại giao dịch chuyển tiền.");
      }

      const oldGoalId = existingTx.goalId || null;
      // Chỉ giao dịch CHI mới gắn được mục tiêu (form ẩn ô Mục tiêu khi đổi sang THU nhưng vẫn gửi giá trị cũ).
      // Liên kết THU có từ trước được giữ nguyên để không âm thầm đổi số đã tích lũy.
      const requestedGoalId = data.goalId || null;
      const isLegacyIncomeLink = existingTx.type === "INCOME" && requestedGoalId === oldGoalId;
      const newGoalId = data.type === "EXPENSE" || isLegacyIncomeLink ? requestedGoalId : null;
      const oldAmount = Number(existingTx.amount);
      const newAmount = Number(data.amount);
      // Rút tiền khỏi mục tiêu: chỉ còn là lệnh rút khi vẫn là khoản thu của đúng mục tiêu đó
      const oldSign = goalSign(existingTx);
      const stillWithdraw = Boolean(existingTx.goalWithdraw) && data.type === "INCOME" && newGoalId !== null && newGoalId === oldGoalId;
      const newSign = goalSign({ goalWithdraw: stillWithdraw });
      const wasMarked = String(existingTx.note || "").includes(DEBT_SYNCED_MARK);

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
          evidenceUrl: keepEvidence ? existingTx.evidenceUrl : newEvidence,
          recordedAt: toInstant(data.recordedAt),
          goalId: newGoalId,
          goalWithdraw: stillWithdraw,
          walletId: data.walletId || null,
          ...original,
        });

      if (data.labels) await setTransactionTags(t, userId, id, data.labels);

      // Vế đối ứng của chuyển khoản: đồng bộ số tiền; thời điểm chỉ đồng bộ khi hai vế vốn cùng lúc
      // (hai sao kê có thể ghi lệch ngày — không ghi đè ngày thật của ngân hàng bên kia)
      if (counterpart) {
        const sameTime = instantMs(counterpart.recordedAt) === instantMs(existingTx.recordedAt);
        await t.orm.public.Transaction
          .where({ id: counterpart.id, userId })
          .update({ amount: String(data.amount), ...(sameTime ? { recordedAt: toInstant(data.recordedAt) } : {}) });
      }

      // Đồng bộ Goal.savedAmount khi thay đổi goalId hoặc thay đổi số tiền (cộng/trừ an toàn đồng thời)
      if (newGoalId && oldGoalId === newGoalId) {
        const delta = subMoney(newSign * newAmount, oldSign * oldAmount);
        if (delta !== 0) await adjustGoalSaved(t, newGoalId, userId, delta);
      } else {
        if (oldGoalId) await adjustGoalSaved(t, oldGoalId, userId, -oldSign * oldAmount);
        if (newGoalId) await adjustGoalSaved(t, newGoalId, userId, newSign * newAmount);
      }
      if (!keepEvidence) replacedEvidence = existingTx.evidenceUrl ?? null;
    });
  } catch (err) {
    await deleteEvidence(userId, [newEvidence]);
    return { error: safeErrorMessage(err, "Không thể cập nhật giao dịch") };
  }
  await deleteEvidence(userId, [replacedEvidence]);

  revalidateAll();
  return { success: true };
}

/** Chuyển giao dịch vào thùng rác. batchId dùng cho nút Hoàn tác (undoDelete). */
export async function deleteTransaction(id: string) {
  const userId = await getUserId();

  const tx = await db.orm.public.Transaction.where({ id, userId }).first();
  if (!tx) return { error: "Không tìm thấy giao dịch" };

  let pairDeleted = false;
  const batch = newTrashBatch();
  const target = { batch, groupId: crypto.randomUUID() };
  try {
    await db.transaction(async (t: any) => {
      // Chuyển khoản nội bộ: xóa cả vế đối ứng, nếu không tổng tiền giữa các ví sẽ lệch
      const counterpart = await findCounterpartTx(t, tx, userId);
      if (!(await trashTxWithEffects(t, tx.id, userId, target))) throw new ActionError("Giao dịch này đã được xóa trước đó.");
      if (counterpart) pairDeleted = await trashTxWithEffects(t, counterpart.id, userId, target);
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa giao dịch") };
  }
  await purgeExpiredTrash(userId);

  revalidateAll();
  return { success: true, pairDeleted, batchId: batch.id };
}

export async function deleteTransactions(ids: string[]) {
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();

  let count = 0;
  const batch = newTrashBatch();
  const deleted = new Set<string>();
  try {
    await db.transaction(async (t: any) => {
      for (const id of ids) {
        if (deleted.has(id)) continue;
        const tx = await t.orm.public.Transaction.where({ id, userId }).first();
        if (!tx) continue;

        const target = { batch, groupId: crypto.randomUUID() };
        const counterpart = await findCounterpartTx(t, tx, userId);
        if (!(await trashTxWithEffects(t, id, userId, target))) continue;
        deleted.add(id);
        count++;

        if (counterpart && !deleted.has(counterpart.id)) {
          if (await trashTxWithEffects(t, counterpart.id, userId, target)) count++;
          deleted.add(counterpart.id);
        }
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa giao dịch") };
  }
  await purgeExpiredTrash(userId);

  revalidateAll();
  return { success: true, count, batchId: batch.id };
}
