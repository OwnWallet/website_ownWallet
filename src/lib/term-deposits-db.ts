// Sổ tiết kiệm có kỳ hạn. Server-only — người gọi phải tự xác thực userId và mở db.transaction.
import { DEFAULT_CATEGORIES } from "@/lib/constants";
import { addMoney } from "@/lib/money";
import { ActionError, lockOwnedRow } from "@/lib/optimistic-update";
import { maturityDate, type OnMaturity } from "@/lib/term-deposit";
import { toDate, toInstant } from "@/lib/utils";

const INTEREST_CATEGORY = "Lãi tiết kiệm";

export async function savingsCategoryId(t: any, userId: string): Promise<string> {
  const existing = await t.orm.public.Category.select("id").where({ userId, type: "SAVINGS" }).first();
  if (existing) return existing.id;
  const preset = DEFAULT_CATEGORIES.find((c) => c.type === "SAVINGS");
  const name = preset?.name ?? "Tiết kiệm & Mục tiêu";
  return (
    await t.orm.public.Category.upsert({
      create: { userId, name, type: "SAVINGS", icon: preset?.icon ?? "🎯", color: preset?.color ?? "#10b981" },
      update: {},
      conflictOn: { userId, name },
    })
  ).id;
}

async function interestCategoryId(t: any, userId: string): Promise<string> {
  return (
    await t.orm.public.Category.upsert({
      create: { userId, name: INTEREST_CATEGORY, type: "INCOME", icon: "🏦", color: "#0d9488" },
      update: {},
      conflictOn: { userId, name: INTEREST_CATEGORY },
    })
  ).id;
}

export async function ownedWalletId(t: any, userId: string, walletId: string | null | undefined): Promise<string | null> {
  if (!walletId) return null;
  if (!(await t.orm.public.Wallet.select("id").where({ id: walletId, userId }).first())) throw new ActionError("Không tìm thấy ví");
  return walletId;
}

/** Tất toán: gốc và lãi về ví. Gốc là tiết kiệm (không tính thu nhập), lãi là thu nhập thật. */
export async function closeDeposit(
  t: any,
  userId: string,
  id: string,
  input: { interest: number; walletId: string | null; at: Date }
): Promise<{ name: string }> {
  const dep = await lockOwnedRow<any>(t.orm.public.TermDeposit, id, userId);
  if (!dep || dep.status !== "ACTIVE") throw new ActionError("Sổ này đã tất toán hoặc không còn");
  const walletId = await ownedWalletId(t, userId, input.walletId);
  const base = { userId, type: "INCOME", walletId, recordedAt: toInstant(input.at) };
  const principalTx = await t.orm.public.Transaction.create({
    ...base,
    amount: String(dep.principal),
    categoryId: await savingsCategoryId(t, userId),
    note: `Tất toán sổ "${dep.name}"`,
  });
  const interestTx = input.interest > 0
    ? await t.orm.public.Transaction.create({
        ...base,
        amount: String(input.interest),
        categoryId: await interestCategoryId(t, userId),
        note: `Lãi sổ "${dep.name}"`,
      })
    : null;
  await t.orm.public.TermDeposit.where({ id, userId }).update({
    status: "CLOSED",
    closedAt: toInstant(input.at),
    closeTxId: principalTx.id,
    interestTxId: interestTx?.id ?? null,
    interestPaid: String(addMoney(dep.interestPaid ?? 0, input.interest)),
  });
  return { name: dep.name };
}

/** Sang kỳ mới. ROLL_ALL: lãi nhập gốc, ghi cặp thu lãi / gửi thêm không gắn ví để báo cáo có lãi mà số dư ví không đổi. */
export async function rollDeposit(
  t: any,
  userId: string,
  id: string,
  input: { interest: number; mode: Exclude<OnMaturity, "CLOSE">; annualRate?: number }
): Promise<{ name: string }> {
  const dep = await lockOwnedRow<any>(t.orm.public.TermDeposit, id, userId);
  if (!dep || dep.status !== "ACTIVE") throw new ActionError("Sổ này đã tất toán hoặc không còn");
  const maturity = toDate(dep.maturityAt);
  const compound = input.mode === "ROLL_ALL";
  if (input.interest > 0) {
    const walletId = compound ? null : await ownedWalletId(t, userId, dep.walletId).catch(() => null);
    const base = { userId, amount: String(input.interest), walletId, recordedAt: toInstant(maturity) };
    await t.orm.public.Transaction.create({ ...base, type: "INCOME", categoryId: await interestCategoryId(t, userId), note: `Lãi sổ "${dep.name}"` });
    if (compound) {
      await t.orm.public.Transaction.create({ ...base, type: "EXPENSE", categoryId: await savingsCategoryId(t, userId), note: `Lãi nhập gốc sổ "${dep.name}"` });
    }
  }
  await t.orm.public.TermDeposit.where({ id, userId }).update({
    principal: compound ? String(addMoney(dep.principal, input.interest)) : dep.principal,
    annualRate: String(input.annualRate ?? dep.annualRate),
    openedAt: toInstant(maturity),
    maturityAt: toInstant(maturityDate(maturity, Number(dep.termMonths))),
    interestPaid: String(addMoney(dep.interestPaid ?? 0, input.interest)),
  });
  return { name: dep.name };
}
