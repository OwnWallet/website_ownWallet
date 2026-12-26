/**
 * Shared financial calculations — the single source of truth for how
 * income, expense, transfers and percentage changes are computed across pages.
 *
 * Internal wallet-to-wallet transfers are stored as a paired EXPENSE + INCOME
 * transaction whose note starts with TRANSFER_PREFIX. They move money between
 * wallets but are NOT real income or spending.
 */

import { fromCents, toCents } from "./money";

export const TRANSFER_PREFIX = "[TRANSFER]";
export const TRANSFER_CATEGORY_NAME = "Chuyển khoản nội bộ";

type TxLike = { note?: string | null; type?: string | null; amount?: unknown };

export function isTransfer(tx: { note?: string | null }): boolean {
  return String(tx.note ?? "").startsWith(TRANSFER_PREFIX);
}

/** Danh mục chỉ dịch chuyển tài sản / công nợ (nạp mục tiêu, mua bán đầu tư, gốc vay – cho vay), không phải thu chi thật */
const NON_CASHFLOW_CATEGORY_TYPES = new Set(["SAVINGS", "INVEST", "DEBT"]);

/**
 * Thu/chi THỰC: loại chuyển khoản nội bộ và các khoản tiết kiệm, đầu tư, nợ — bỏ 50 triệu vào quỹ hay mua cổ phiếu
 * không phải là "chi tiêu", đi vay không phải là "thu nhập". Dùng chung cho Dashboard, Báo cáo, Burn rate.
 *
 * @param includeTransfers true khi xem riêng 1 ví: chuyển khoản thật sự làm tiền vào/ra ví đó
 */
export function isRealFlow(
  tx: { note?: string | null; type?: string | null },
  categoryType: string | null | undefined,
  { includeTransfers = false }: { includeTransfers?: boolean } = {}
): boolean {
  if (tx.type !== "INCOME" && tx.type !== "EXPENSE") return false;
  // Danh mục "Chuyển khoản nội bộ" xét theo tiền tố ghi chú, không theo loại danh mục
  if (isTransfer(tx)) return includeTransfers;
  return !NON_CASHFLOW_CATEGORY_TYPES.has(categoryType ?? "");
}

type TransferSide = {
  id: string;
  note?: string | null;
  type?: string | null;
  amount?: unknown;
  walletId?: string | null;
  recordedAt?: unknown;
};

export function instantMs(value: unknown): number | null {
  if (value == null) return null;
  if (value instanceof Date) return value.getTime();
  const v = value as { epochMilliseconds?: number; toString?: () => string };
  if (typeof v.epochMilliseconds === "number") return v.epochMilliseconds;
  const ms = Date.parse(String(value));
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Tìm vế đối ứng của một giao dịch chuyển khoản nội bộ.
 * Hai vế được tạo cùng lúc: cùng số tiền, cùng thời điểm, ngược chiều, khác ví, đều có tiền tố [TRANSFER].
 * Trả null nếu là chuyển khoản một vế (VD import sao kê chỉ ghi một phía) hoặc không xác định chắc chắn.
 */
export function findTransferCounterpart<T extends TransferSide>(tx: TransferSide, candidates: T[]): T | null {
  if (!isTransfer(tx)) return null;
  const ms = instantMs(tx.recordedAt);
  const cents = toCents(tx.amount as number | string | null | undefined);
  const matches = candidates.filter(
    (c) =>
      c.id !== tx.id &&
      isTransfer(c) &&
      c.type !== tx.type &&
      (c.type === "INCOME" || c.type === "EXPENSE") &&
      (c.walletId ?? null) !== (tx.walletId ?? null) &&
      toCents(c.amount as number | string | null | undefined) === cents &&
      ms !== null &&
      instantMs(c.recordedAt) === ms
  );
  // Nhiều ứng viên giống hệt nhau → không đoán, coi như không xác định
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Sum real income and expense. Transfers are excluded by default; pass
 * `excludeTransfers: false` when looking at a single wallet, where a transfer
 * really does move money in or out of that wallet.
 */
export function sumIncomeExpense(
  txs: readonly TxLike[],
  { excludeTransfers = true }: { excludeTransfers?: boolean } = {}
): { income: number; expense: number; net: number } {
  // Cộng bằng xu (số nguyên) để tổng chính xác tuyệt đối.
  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (excludeTransfers && isTransfer(t)) continue;
    const amt = toCents(t.amount as number | string | null | undefined);
    if (t.type === "INCOME") income += amt;
    else if (t.type === "EXPENSE") expense += amt;
  }
  return { income: fromCents(income), expense: fromCents(expense), net: fromCents(income - expense) };
}

/**
 * Percentage change from `prev` to `curr` as a plain number (format at render time).
 * Returns null when there is no meaningful baseline (prev is 0).
 */
export function pctChange(curr: number, prev: number): number | null {
  if (!prev) return null;
  return ((curr - prev) / Math.abs(prev)) * 100;
}

/** Unclamped percentage (e.g. 250 for an overspent budget). 0 when total <= 0. */
export function percentOf(current: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.max(0, (current / total) * 100);
}
