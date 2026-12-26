// Ví kèm số dư và tình trạng thẻ. Server-only — người gọi phải tự xác thực userId.
import { cache } from "react";
import { db } from "@/lib/db";
import {
  getCreditDebt,
  getCreditUtilization,
  getInstallmentProgress,
  getStatementSummary,
  getWalletKind,
  type CardTx,
  type InstallmentLike,
} from "@/lib/credit-card";
import { isForeign, originalBalance } from "@/lib/currency";
import { fromCents, subMoney, sumMoney, toCents } from "@/lib/money";
import { walletStatsDb } from "@/lib/tx-aggregates";
import { serializeData, toDate } from "@/lib/utils";

/**
 * Dùng chung trong 1 request (layout + page cùng gọi getWallets) — chỉ tính 1 lần.
 * Số dư tính bằng SQL GROUP BY thay vì tải toàn bộ lịch sử giao dịch về JS.
 */
export const getWalletsForUser = cache(async (userId: string) => {
  const rawWallets = (await db.orm.public.Wallet
    .where((w) => w.userId.eq(userId))
    .orderBy((w) => w.createdAt.asc())
    .all()) as any[];

  // Chỉ thẻ tín dụng mới cần danh sách giao dịch chi tiết (để tính kỳ sao kê)
  const creditIds = rawWallets.filter((w) => getWalletKind(w) === "CREDIT").map((w) => w.id as string);

  const foreignIds = rawWallets.filter((w) => isForeign(w.currency)).map((w) => w.id as string);

  const [walletStats, cardTxRows, installments, foreignTxs] = await Promise.all([
    walletStatsDb(userId),
    creditIds.length > 0
      ? db.orm.public.Transaction
          .select("amount", "type", "walletId", "recordedAt")
          .where((t) => t.userId.eq(userId))
          .where((t: any) => t.walletId.in(creditIds))
          .all()
      : Promise.resolve([]),
    creditIds.length > 0
      ? db.orm.public.CardInstallment.where((i) => i.userId.eq(userId)).all()
      : Promise.resolve([]),
    foreignIds.length > 0
      ? db.orm.public.Transaction
          .select("amount", "type", "walletId", "originalAmount", "originalCurrency")
          .where({ userId })
          .where((t: any) => t.walletId.in(foreignIds))
          .all()
      : Promise.resolve([]),
  ]);

  // Giao dịch & trả góp theo từng thẻ tín dụng (để tính kỳ sao kê).
  const cardTxs = new Map<string, CardTx[]>();
  const now = new Date();
  for (const t of cardTxRows as any[]) {
    if (!t.walletId) continue;
    if (!cardTxs.has(t.walletId)) cardTxs.set(t.walletId, []);
    cardTxs.get(t.walletId)!.push({ amount: Number(t.amount), type: t.type, recordedAt: toDate(t.recordedAt) });
  }
  const cardInstallments = new Map<string, InstallmentLike[]>();
  for (const i of installments as any[]) {
    if (!cardInstallments.has(i.walletId)) cardInstallments.set(i.walletId, []);
    cardInstallments.get(i.walletId)!.push({
      principal: Number(i.principal),
      months: Number(i.months),
      feeAmount: Number(i.feeAmount),
      startDate: toDate(i.startDate),
    });
  }

  // No auto-seeding: a user with no wallets sees an empty state, and
  // unassigned transactions stay unassigned.
  const wallets = rawWallets;

  // income/expense are REAL flows (transfers excluded). Transfers are tracked
  // separately because they still move this wallet's balance. (Đơn vị: xu)
  type Stat = { income: number; expense: number; transferIn: number; transferOut: number; txCount: number };
  const emptyStat = (): Stat => ({ income: 0, expense: 0, transferIn: 0, transferOut: 0, txCount: 0 });

  const walletsWithStats = wallets.map((w: any) => {
    const stat = walletStats.get(w.id) || emptyStat();
    const currentBalance = fromCents(
      toCents(w.balance) + stat.income - stat.expense + stat.transferIn - stat.transferOut
    );
    const kind = getWalletKind(w);
    let credit = null;
    if (kind === "CREDIT") {
      const creditLimit = Number(w.creditLimit ?? 0);
      const creditDebt = getCreditDebt(currentBalance);
      const insts = cardInstallments.get(w.id) || [];
      const summary = getStatementSummary(
        { initialBalance: Number(w.balance), statementDay: w.statementDay, paymentDueDay: w.paymentDueDay },
        cardTxs.get(w.id) || [],
        insts,
        now
      );
      const activeInstallments = insts
        .map((i) => getInstallmentProgress(i, w.statementDay, now))
        .filter((p) => !p.isCompleted);
      credit = {
        creditLimit,
        creditDebt,
        availableCredit: subMoney(creditLimit, creditDebt),
        utilization: getCreditUtilization(creditDebt, creditLimit),
        activeInstallmentCount: activeInstallments.length,
        installmentRemaining: sumMoney(activeInstallments.map((p) => p.remainingAmount)),
        statement: {
          lastStatementDate: summary.lastStatementDate.toISOString(),
          nextStatementDate: summary.nextStatementDate.toISOString(),
          dueDate: summary.dueDate.toISOString(),
          daysUntilDue: summary.daysUntilDue,
          daysUntilNextStatement: summary.daysUntilNextStatement,
          statementAmount: summary.statementAmount,
          paidSinceStatement: summary.paidSinceStatement,
          remainingDue: summary.remainingDue,
          installmentDueThisStatement: summary.installmentDueThisStatement,
          status: summary.status,
        },
      };
    }
    return {
      ...w,
      type: kind,
      creditLimit: w.creditLimit != null ? Number(w.creditLimit) : null,
      credit,
      openingOriginal: w.openingOriginal != null ? Number(w.openingOriginal) : null,
      original: isForeign(w.currency) ? originalBalance(w, (foreignTxs as any[]).filter((t) => t.walletId === w.id)) : null,
      balance: Number(w.balance),
      currentBalance,
      income: fromCents(stat.income),
      expense: fromCents(stat.expense),
      transferIn: fromCents(stat.transferIn),
      transferOut: fromCents(stat.transferOut),
      txCount: stat.txCount,
    };
  });

  return serializeData(walletsWithStats);
});
