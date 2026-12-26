"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { offsetDebts, personKey } from "@/lib/counterparty";
import { db } from "@/lib/db";
import { computeDebtStatus } from "@/lib/debt-sync-db";
import { splitGroup } from "@/lib/group-split";
import { addMoney, subMoney, sumMoney, toCents } from "@/lib/money";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { createReceivableTx } from "@/lib/receivable-db";
import { formatCurrency, toInstant } from "@/lib/utils";
import { BANKS } from "@/lib/vietqr";

type Result = { error: string } | { success: true; message: string };

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

const BankSchema = z.object({
  person: z.string().trim().min(1).max(100),
  bankBin: z.string().refine((v) => BANKS.some((b) => b.bin === v), "Chọn ngân hàng"),
  accountNumber: z.string().transform((v) => v.replace(/[^A-Za-z0-9]/g, "")).pipe(z.string().min(4, "Số tài khoản chưa đúng").max(19, "Số tài khoản chưa đúng")),
});

export async function saveCounterpartyBank(input: z.input<typeof BankSchema>): Promise<Result> {
  const userId = await getUserId();
  const parsed = BankSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { person, bankBin, accountNumber } = parsed.data;
  const rows = (await db.orm.public.Counterparty.where({ userId }).all()) as { id: string; name: string }[];
  const name = rows.find((r) => personKey(r.name) === personKey(person))?.name ?? person;
  await db.orm.public.Counterparty.upsert({
    create: { userId, name, bankBin, accountNumber },
    update: { bankBin, accountNumber },
    conflictOn: { userId, name },
  });
  revalidatePath("/debts");
  return { success: true, message: `Đã lưu tài khoản của ${name}` };
}

/** Cấn trừ các khoản hai bên nợ nhau. Không có tiền chuyển đi nên không tạo giao dịch. */
export async function offsetWithPerson(person: string): Promise<Result> {
  const userId = await getUserId();
  if (typeof person !== "string") return { error: "Không tìm thấy người này" };
  try {
    const amount = await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      const ids = ((await orm.Debt.where({ userId }).where((d: any) => d.status.neq("PAID")).all()) as any[])
        .filter((d) => personKey(d.person) === personKey(person))
        .map((d) => d.id)
        .sort();
      const debts: any[] = [];
      for (const id of ids) {
        const debt = await lockOwnedRow<any>(orm.Debt, id, userId);
        if (debt && debt.status !== "PAID") debts.push(debt);
      }
      // Khoản cũ được trả trước
      debts.sort((a, b) => Number(a.createdAt.epochMilliseconds ?? a.createdAt) - Number(b.createdAt.epochMilliseconds ?? b.createdAt));
      const offset = offsetDebts(debts);
      if (offset.parts.length === 0) throw new ActionError("Hai bên không còn khoản nào để cấn trừ");
      for (const part of offset.parts) {
        const debt = debts.find((d) => d.id === part.id);
        const paid = addMoney(debt.paidAmount ?? 0, part.amount);
        await orm.Debt.where({ id: debt.id, userId }).update({ paidAmount: String(paid), status: computeDebtStatus(Number(debt.amount), paid) });
        await orm.DebtLog.create({ type: "PAYMENT", amount: String(part.amount), note: "Cấn trừ công nợ hai chiều", debtId: debt.id });
      }
      return offset.amount;
    });
    for (const path of ["/debts", "/dashboard"]) revalidatePath(path);
    return { success: true, message: `Đã cấn trừ ${formatCurrency(amount)} mỗi bên` };
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể cấn trừ công nợ") };
  }
}

const GroupSchema = z.object({
  title: z.string().trim().min(1, "Nhập tên khoản chi").max(120),
  recordedAt: z.coerce.date(),
  walletId: z.string().max(100),
  categoryId: z.string().max(100),
  /** Người đầu tiên là chủ tài khoản */
  people: z
    .array(z.object({ name: z.string().trim().min(1, "Nhập tên từng người").max(100), paid: z.number().min(0).max(1e12), weight: z.number().min(0).max(1e12) }))
    .min(2, "Cần ít nhất 2 người")
    .max(30),
});
export type GroupExpenseInput = z.input<typeof GroupSchema>;

/** Ghi phần liên quan đến bạn của một lần chia tiền nhóm: chi tiêu, tiền trả hộ và khoản nợ */
export async function createGroupExpense(input: GroupExpenseInput): Promise<Result> {
  const userId = await getUserId();
  const parsed = GroupSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { title, walletId, categoryId, people } = parsed.data;
  if (new Set(people.map((p) => personKey(p.name))).size !== people.length) return { error: "Tên từng người phải khác nhau" };
  const split = splitGroup(people);
  if (!(split.total > 0)) return { error: "Nhập số tiền đã trả" };
  if (!people.some((p) => p.weight > 0)) return { error: "Nhập phần của từng người" };

  const recordedAt = toInstant(parsed.data.recordedAt);
  const lent = split.transfers.filter((x) => x.to === 0);
  const borrowed = split.transfers.filter((x) => x.from === 0);
  const spent = subMoney(people[0].paid, sumMoney(lent.map((x) => x.amount)));
  try {
    await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      if (walletId && !(await orm.Wallet.select("id").where({ id: walletId, userId }).first())) throw new ActionError("Không tìm thấy ví");
      const splitGroupId = lent.length > 0 && toCents(spent) > 0 ? crypto.randomUUID() : null;
      if (toCents(spent) > 0) {
        const category = await orm.Category.where({ id: categoryId, userId, type: "EXPENSE" }).first();
        if (!category) throw new ActionError("Chọn danh mục chi tiêu");
        await orm.Transaction.create({
          userId, amount: String(spent), type: "EXPENSE", categoryId, walletId: walletId || null, recordedAt, note: title, splitGroupId,
        });
      }
      for (const x of lent) {
        await createReceivableTx(t, {
          userId, amount: x.amount, person: people[x.from].name, description: title, walletId: walletId || null, recordedAt, splitGroupId,
        });
      }
      for (const x of borrowed) {
        const debt = await orm.Debt.create({
          userId, person: people[x.to].name, amount: String(x.amount), direction: "OWE", note: `Chia tiền: ${title}`, createdAt: recordedAt,
        });
        await orm.DebtLog.create({ type: "INIT", amount: String(x.amount), note: `Chia tiền: ${title}`, debtId: debt.id, recordedAt });
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể lưu lần chia tiền") };
  }
  for (const path of ["/debts", "/dashboard", "/transactions", "/wallets", "/budget", "/reports"]) revalidatePath(path);
  return { success: true, message: `Đã ghi "${title}"` };
}
