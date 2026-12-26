// Chi hộ người khác. Server-only — người gọi phải tự xác thực userId và mở db.transaction.
import { formatTransactionNote } from "@/lib/constants";
import { applyDebtSync } from "@/lib/debt-sync-db";
import { toDate } from "@/lib/utils";

const DEBT_SYNCED_MARK = "[Đã vào sổ nợ]";
const RECEIVABLE_CATEGORY = "Nợ phải thu";

/** Ghi khoản chi hộ (danh mục nợ nên không tính vào chi tiêu) và khoản nợ phải thu tương ứng */
export async function createReceivableTx(
  t: any,
  input: {
    userId: string;
    amount: number;
    person: string;
    description: string;
    walletId: string | null;
    recordedAt: any;
    splitGroupId?: string | null;
    /** Cộng vào khoản đang mở của cùng người thay vì tạo khoản mới */
    mergeOpen?: boolean;
  }
): Promise<void> {
  const { userId, amount, person } = input;
  const orm = t.orm.public;
  const category = await orm.Category.upsert({
    create: { userId, name: RECEIVABLE_CATEGORY, type: "DEBT", color: "#f59e0b", icon: "📩" },
    update: {},
    conflictOn: { userId, name: RECEIVABLE_CATEGORY },
  });
  const tx = await orm.Transaction.create({
    userId,
    amount: String(amount),
    type: "EXPENSE",
    categoryId: category.id,
    walletId: input.walletId,
    recordedAt: input.recordedAt,
    splitGroupId: input.splitGroupId ?? null,
    note: `${formatTransactionNote({ tag: null, description: input.description, debtPerson: person })} ${DEBT_SYNCED_MARK}`,
  });
  const open = input.mergeOpen
    ? ((await orm.Debt.where({ userId, direction: "OWED" }).where((d: any) => d.status.neq("PAID")).all()) as any[]).find(
        (d) => d.person.trim().toLowerCase() === person.trim().toLowerCase()
      )
    : null;
  await applyDebtSync(t, {
    userId,
    txId: tx.id,
    amount,
    recordedAt: toDate(input.recordedAt),
    direction: "OWED",
    isRepayment: false,
    person,
    mode: open ? "MERGE" : "NEW",
    targetDebtId: open?.id ?? null,
  });
}
