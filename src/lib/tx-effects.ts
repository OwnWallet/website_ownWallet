// Hiệu ứng phụ khi sửa/xóa giao dịch (mục tiêu, sổ nợ, trả góp, chuyển khoản, đầu tư).
// Server-only — KHÔNG phải server action: người gọi phải tự xác thực userId và mở db.transaction.
import { reverseDebtLogsForTx } from "@/lib/debt-sync-db";
import { findTransferCounterpart, isTransfer } from "@/lib/finance";
import { addMoney } from "@/lib/money";
import { ActionError, lockOwnedRow, updateWithRetry } from "@/lib/optimistic-update";

/** Cộng/trừ Goal.savedAmount an toàn khi có request đồng thời; không để âm */
export async function adjustGoalSaved(t: any, goalId: string, userId: string, delta: number) {
  await updateWithRetry(t.orm.public.Goal, { id: goalId, userId }, "savedAmount", (g: any) => ({
    savedAmount: String(Math.max(0, addMoney(g.savedAmount ?? 0, delta))),
  }));
}

/**
 * Vế đối ứng của giao dịch chuyển khoản nội bộ.
 * Ưu tiên mã nhóm transferGroupId (chính xác, kể cả khi hai vế lệch ngày do import sao kê);
 * dữ liệu cũ chưa có mã thì ghép theo cùng thời điểm, cùng số tiền, ngược chiều, khác ví.
 * null nếu không phải chuyển khoản hoặc là chuyển khoản một vế.
 */
export async function findCounterpartTx(t: any, tx: any, userId: string): Promise<any | null> {
  if (tx.transferGroupId) {
    const legs = (await t.orm.public.Transaction.where({ userId, transferGroupId: tx.transferGroupId }).all()) as any[];
    return legs.find((l) => l.id !== tx.id) ?? null;
  }
  if (!isTransfer(tx) || !tx.recordedAt) return null;
  const candidates = (await t.orm.public.Transaction
    .where({ userId, transferGroupId: null })
    .where((r: any) => r.recordedAt.gte(tx.recordedAt))
    .where((r: any) => r.recordedAt.lte(tx.recordedAt))
    .all()) as any[];
  return findTransferCounterpart(tx, candidates);
}

/**
 * Xóa 1 giao dịch kèm các hiệu ứng phụ (mục tiêu, sổ nợ, trả góp thẻ) — dùng trong transaction.
 * @param removedEvidence nhận ảnh chứng từ của giao dịch đã xóa — người gọi dọn bằng deleteEvidence SAU khi commit
 * @returns false nếu giao dịch đã bị request khác xóa trước (không hoàn tác hiệu ứng phụ lần 2)
 */
export async function deleteTxWithEffects(
  t: any,
  txId: string,
  userId: string,
  removedEvidence: (string | null)[]
): Promise<boolean> {
  const tx = await lockOwnedRow<any>(t.orm.public.Transaction, txId, userId);
  if (!tx) return false;

  // Giao dịch gốc đã chuyển đổi trả góp: xóa sẽ làm sai sao kê thẻ (gốc trả góp vẫn được tính)
  const installment = await t.orm.public.CardInstallment.where({ userId, transactionId: tx.id }).first();
  if (installment) {
    throw new ActionError(
      `Giao dịch này đã được chuyển đổi trả góp ("${installment.name}"). Hãy xóa khoản trả góp ở trang Ví trước.`
    );
  }
  // Giao dịch phí chuyển đổi: gỡ liên kết và bỏ phí khỏi lịch trả góp — dư nợ thẻ đã giảm đúng bằng phí,
  // giữ feeAmount sẽ làm số tiền sao kê bị tính thiếu
  const feeOf = await t.orm.public.CardInstallment.where({ userId, feeTransactionId: tx.id }).first();
  if (feeOf) {
    await t.orm.public.CardInstallment.where({ id: feeOf.id, userId }).update({ feeTransactionId: null, feeAmount: "0" });
  }

  await t.orm.public.Transaction.where({ id: tx.id, userId }).delete();
  if (tx.goalId) await adjustGoalSaved(t, tx.goalId, userId, -Number(tx.amount));
  await reverseDebtLogsForTx(t, tx.id, userId);
  // Nhật ký đầu tư vẫn giữ, chỉ gỡ liên kết tới giao dịch ví vừa xóa
  await t.orm.public.InvestLog.where({ txId: tx.id }).updateAndCount({ txId: null });
  removedEvidence.push(tx.evidenceUrl ?? null);
  return true;
}
