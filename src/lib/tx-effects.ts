// Hiệu ứng phụ khi sửa/xóa giao dịch (mục tiêu, sổ nợ, trả góp, chuyển khoản, đầu tư).
// Server-only — KHÔNG phải server action: người gọi phải tự xác thực userId và mở db.transaction.
import { reapplyDebtUndo, reverseDebtLogsForTx } from "@/lib/debt-sync-db";
import { findTransferCounterpart, isTransfer } from "@/lib/finance";
import { addMoney, subMoney } from "@/lib/money";
import { ActionError, lockOwnedRow, updateWithRetry } from "@/lib/optimistic-update";
import { setTransactionTags } from "@/lib/tags-db";
import { packTrash, type TrashPayload, type TrashTarget } from "@/lib/trash";

/**
 * Cộng/trừ Goal.savedAmount an toàn khi có request đồng thời; không để âm.
 * @returns mức thay đổi thực tế (khác delta khi bị chặn ở 0), null nếu mục tiêu không còn
 */
export async function adjustGoalSaved(t: any, goalId: string, userId: string, delta: number): Promise<number | null> {
  const res = await updateWithRetry<any, { savedAmount: string }>(t.orm.public.Goal, { id: goalId, userId }, "savedAmount", (g: any) => ({
    savedAmount: String(Math.max(0, addMoney(g.savedAmount ?? 0, delta))),
  }));
  return res ? subMoney(res.patch.savedAmount, res.before.savedAmount ?? 0) : null;
}

/** Giao dịch gửi / tất toán của sổ tiết kiệm: sửa hay xóa riêng sẽ làm tiền vừa ở ví vừa ở sổ */
export async function assertNotDepositTx(t: any, txId: string, userId: string): Promise<void> {
  const dep = (await t.orm.public.TermDeposit.select("name").where({ userId, openTxId: txId }).first()) ??
    (await t.orm.public.TermDeposit.select("name").where({ userId, closeTxId: txId }).first());
  if (dep) throw new ActionError(`Giao dịch này thuộc sổ tiết kiệm "${dep.name}". Hãy xóa hoặc sửa sổ ở trang Mục tiêu & Tiết kiệm.`);
}

/** Chiều tác động của giao dịch lên savedAmount: rút tiền khỏi mục tiêu làm giảm */
export function goalSign(tx: { goalWithdraw?: boolean | null }): 1 | -1 {
  return tx.goalWithdraw ? -1 : 1;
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
 * Chuyển 1 giao dịch vào thùng rác và hoàn tác các hiệu ứng phụ (mục tiêu, sổ nợ, trả góp thẻ, đầu tư) —
 * dùng trong transaction. Ảnh chứng từ đi theo vào thùng rác, chỉ dọn khi xóa vĩnh viễn.
 * @returns false nếu giao dịch đã bị request khác xóa trước (không hoàn tác hiệu ứng phụ lần 2)
 */
export async function trashTxWithEffects(t: any, txId: string, userId: string, target: TrashTarget): Promise<boolean> {
  const tx = await lockOwnedRow<any>(t.orm.public.Transaction, txId, userId);
  if (!tx) return false;

  // Giao dịch gốc đã chuyển đổi trả góp: xóa sẽ làm sai sao kê thẻ (gốc trả góp vẫn được tính)
  const installment = await t.orm.public.CardInstallment.where({ userId, transactionId: tx.id }).first();
  if (installment) {
    throw new ActionError(
      `Giao dịch này đã được chuyển đổi trả góp ("${installment.name}"). Hãy xóa khoản trả góp ở trang Ví trước.`
    );
  }
  await assertNotDepositTx(t, tx.id, userId);
  // Giao dịch phí chuyển đổi: gỡ liên kết và bỏ phí khỏi lịch trả góp — dư nợ thẻ đã giảm đúng bằng phí,
  // giữ feeAmount sẽ làm số tiền sao kê bị tính thiếu
  const feeOf = await t.orm.public.CardInstallment.where({ userId, feeTransactionId: tx.id }).first();
  if (feeOf) {
    await t.orm.public.CardInstallment.where({ id: feeOf.id, userId }).update({ feeTransactionId: null, feeAmount: "0" });
  }

  const category = await t.orm.public.Category.where({ id: tx.categoryId, userId }).first();
  const wallet = tx.walletId ? await t.orm.public.Wallet.select("id", "name").where({ id: tx.walletId, userId }).first() : null;

  const tagLinks = (await t.orm.public.TransactionTag.select("tagId").where({ transactionId: tx.id }).all()) as any[];
  const tags = tagLinks.length ? ((await t.orm.public.Tag.select("id", "name").where({ userId }).all()) as any[]) : [];
  const labels = tags.filter((x) => tagLinks.some((l) => l.tagId === x.id)).map((x) => x.name as string);

  await t.orm.public.Transaction.where({ id: tx.id, userId }).delete();
  const goalDelta = tx.goalId ? await adjustGoalSaved(t, tx.goalId, userId, -goalSign(tx) * Number(tx.amount)) : null;
  const debtUndo = await reverseDebtLogsForTx(t, tx.id, userId);
  // Nhật ký đầu tư vẫn giữ, chỉ gỡ liên kết tới giao dịch ví vừa xóa
  const investLogs = (await t.orm.public.InvestLog.select("id").where({ txId: tx.id }).all()) as { id: string }[];
  if (investLogs.length > 0) await t.orm.public.InvestLog.where({ txId: tx.id }).updateAndCount({ txId: null });

  const { evidenceUrl, updatedAt: _updatedAt, ...txRow } = tx;
  const payload: TrashPayload = {
    v: 1,
    seq: target.batch.seq++,
    tx: txRow,
    category: category ? { name: category.name, type: category.type, color: category.color, icon: category.icon ?? null } : null,
    walletName: wallet?.name ?? null,
    goalDelta,
    debtUndo,
    investLogIds: investLogs.map((l) => l.id),
    labels,
    installmentFee: feeOf ? { id: feeOf.id, feeAmount: String(feeOf.feeAmount) } : null,
  };
  await t.orm.public.TrashItem.create({
    batchId: target.batch.id,
    groupId: target.groupId,
    payload: packTrash(payload),
    evidenceUrl: evidenceUrl ?? null,
    userId,
  });
  return true;
}

/**
 * Dựng lại 1 giao dịch từ thùng rác (cùng id) và các hiệu ứng phụ — dùng trong transaction, sau khi đã lấy mục ra khỏi thùng rác.
 * @returns những phần không gắn lại được vì dữ liệu liên quan đã bị xóa / thay đổi
 */
export async function restoreTxWithEffects(t: any, payload: TrashPayload, evidenceUrl: string | null, userId: string): Promise<string[]> {
  const warnings: string[] = [];
  const row = payload.tx;

  let categoryId: string = row.categoryId;
  if (!(await t.orm.public.Category.select("id").where({ id: categoryId, userId }).first())) {
    if (!payload.category) throw new ActionError("Danh mục của giao dịch này không còn, không thể khôi phục.");
    // Danh mục đã bị xóa → dùng lại danh mục cùng tên, hoặc tạo lại
    const category = await t.orm.public.Category.upsert({
      create: { ...payload.category, userId },
      update: {},
      conflictOn: { userId, name: payload.category.name },
    });
    categoryId = category.id;
  }

  let walletId: string | null = row.walletId ?? null;
  if (walletId && !(await t.orm.public.Wallet.select("id").where({ id: walletId, userId }).first())) {
    walletId = null;
    warnings.push(`ví "${payload.walletName ?? ""}" đã bị xóa`);
  }

  let goalId: string | null = row.goalId ?? null;
  if (goalId) {
    // Trả lại đúng phần đã trừ khi xóa
    const applied = await adjustGoalSaved(t, goalId, userId, -(payload.goalDelta ?? 0));
    if (applied === null) {
      goalId = null;
      warnings.push("mục tiêu đã bị xóa");
    }
  }

  await t.orm.public.Transaction.create({ ...row, categoryId, walletId, goalId, evidenceUrl, userId });
  if (payload.labels?.length) await setTransactionTags(t, userId, row.id, payload.labels);

  if (!(await reapplyDebtUndo(t, payload.debtUndo, userId))) warnings.push("khoản nợ liên quan đã thay đổi");

  for (const id of payload.investLogIds) {
    const log = await t.orm.public.InvestLog.select("id", "investmentId").where({ id, txId: null }).first();
    const owned = log && (await t.orm.public.Investment.select("id").where({ id: log.investmentId, userId }).first());
    if (owned) await t.orm.public.InvestLog.where({ id, txId: null }).updateAndCount({ txId: row.id });
  }

  if (payload.installmentFee) {
    const { id, feeAmount } = payload.installmentFee;
    const linked = await t.orm.public.CardInstallment
      .where({ id, userId, feeTransactionId: null })
      .updateAndCount({ feeTransactionId: row.id, feeAmount });
    if (linked === 0) warnings.push("khoản trả góp đã bị xóa");
  }
  return warnings;
}
