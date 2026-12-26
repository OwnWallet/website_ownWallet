"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { ON_MATURITY, maturityDate } from "@/lib/term-deposit";
import { closeDeposit, ownedWalletId, rollDeposit, savingsCategoryId } from "@/lib/term-deposits-db";
import { newTrashBatch } from "@/lib/trash";
import { trashTxWithEffects } from "@/lib/tx-effects";
import { toDate, toInstant } from "@/lib/utils";

type Result = { error?: string };

const vnDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày")
  .transform((d) => new Date(`${d}T00:00:00+07:00`));
const wallet = z.string().max(100).transform((v) => v || null);

const OpenSchema = z.object({
  name: z.string().trim().min(1, "Đặt tên cho sổ").max(80),
  principal: z.coerce.number().positive("Số tiền gửi phải lớn hơn 0").max(1e13),
  annualRate: z.coerce.number().min(0, "Lãi suất không hợp lệ").max(50, "Lãi suất không hợp lệ"),
  termMonths: z.coerce.number().int().min(1, "Kỳ hạn từ 1 tháng").max(120),
  openedAt: vnDay,
  onMaturity: z.enum(ON_MATURITY),
  walletId: wallet,
  /** Sổ mở từ trước, tiền đã rời ví rồi: không trừ ví lần nữa */
  alreadyOpen: z.preprocess((v) => v === "on", z.boolean()),
});

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

async function run(work: (t: any, userId: string) => Promise<unknown>, fallback: string): Promise<Result> {
  const userId = await getUserId();
  try {
    await db.transaction((t: any) => work(t, userId));
  } catch (err) {
    return { error: safeErrorMessage(err, fallback) };
  }
  for (const path of ["/goals", "/wallets", "/transactions", "/dashboard", "/income", "/reports"]) revalidatePath(path);
  return {};
}

export async function openTermDeposit(formData: FormData): Promise<Result> {
  const parsed = OpenSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { alreadyOpen, openedAt, principal, annualRate, walletId, ...d } = parsed.data;
  return run(async (t, userId) => {
    const wId = await ownedWalletId(t, userId, walletId);
    let openTxId: string | null = null;
    if (!alreadyOpen) {
      if (!wId) throw new ActionError("Chọn ví trích tiền, hoặc đánh dấu sổ đã mở từ trước");
      const tx = await t.orm.public.Transaction.create({
        userId, amount: String(principal), type: "EXPENSE", walletId: wId,
        categoryId: await savingsCategoryId(t, userId),
        note: `Gửi tiết kiệm "${d.name}"`,
        recordedAt: toInstant(openedAt),
      });
      openTxId = tx.id;
    }
    await t.orm.public.TermDeposit.create({
      ...d, userId, walletId: wId, openTxId,
      principal: String(principal),
      annualRate: String(annualRate),
      openedAt: toInstant(openedAt),
      maturityAt: toInstant(maturityDate(openedAt, d.termMonths)),
    });
  }, "Không thể mở sổ tiết kiệm");
}

const CloseSchema = z.object({ interest: z.coerce.number().min(0, "Tiền lãi không hợp lệ").max(1e13), walletId: wallet, at: vnDay });

export async function closeTermDeposit(id: string, formData: FormData): Promise<Result> {
  const parsed = CloseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  return run((t, userId) => closeDeposit(t, userId, id, parsed.data), "Không thể tất toán sổ");
}

const RollSchema = z.object({
  interest: z.coerce.number().min(0, "Tiền lãi không hợp lệ").max(1e13),
  annualRate: z.coerce.number().min(0).max(50, "Lãi suất không hợp lệ"),
  mode: z.enum(["ROLL_PRINCIPAL", "ROLL_ALL"]),
});

export async function rollTermDeposit(id: string, formData: FormData): Promise<Result> {
  const parsed = RollSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  return run(async (t, userId) => {
    const dep = await lockOwnedRow<any>(t.orm.public.TermDeposit, id, userId);
    if (dep && toDate(dep.maturityAt) > new Date()) throw new ActionError("Sổ chưa đến ngày đáo hạn");
    await rollDeposit(t, userId, id, parsed.data);
  }, "Không thể tái tục sổ");
}

/** Xóa sổ ghi nhầm; giao dịch gửi / tất toán của sổ vào thùng rác nên số dư ví trở lại như cũ */
export async function deleteTermDeposit(id: string): Promise<Result> {
  return run(async (t, userId) => {
    const dep = await lockOwnedRow<any>(t.orm.public.TermDeposit, id, userId);
    if (!dep) throw new ActionError("Không tìm thấy sổ");
    await t.orm.public.TermDeposit.where({ id, userId }).delete();
    const batch = newTrashBatch();
    const groupId = crypto.randomUUID();
    for (const txId of [dep.openTxId, dep.closeTxId, dep.interestTxId]) {
      if (txId) await trashTxWithEffects(t, txId, userId, { batch, groupId });
    }
  }, "Không thể xóa sổ");
}
