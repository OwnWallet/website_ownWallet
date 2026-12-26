"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toCents, fromCents } from "@/lib/money";
import { toInstant } from "@/lib/utils";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { newTrashBatch } from "@/lib/trash";
import { trashTxWithEffects } from "@/lib/tx-effects";
import { updateInvestmentPrices } from "@/lib/market-prices";
import { ownedWalletId } from "@/lib/term-deposits-db";
import {
  AllocationSchema,
  EditInvestmentSchema,
  InvestIncomeSchema,
  InvestmentSchema,
  UpdatePriceSchema,
  InvestLogSchema,
} from "@/schemas/investment";

async function getUserId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

/**
 * Danh mục "Đầu tư" (type INVEST) cho giao dịch mua/bán đầu tư — tạo nếu chưa có.
 * Không lấy một danh mục thu/chi bất kỳ (VD "Lương", "Ăn uống") vì sẽ làm sai báo cáo & ngân sách.
 */
async function getOrCreateInvestCategory(tx: any, userId: string) {
  const existing = await tx.orm.public.Category.where({ userId, type: "INVEST" }).first();
  if (existing) return existing;
  return tx.orm.public.Category.create({
    name: "Đầu tư",
    type: "INVEST",
    icon: "📈",
    color: "#6366f1",
    userId,
  });
}

/** Làm tròn tiền về 2 chữ số lẻ (loại sai số dấu phẩy động, VD 0.1 × 3 = 0.30000000000000004) */
function roundMoney(value: number): number {
  return fromCents(toCents(value));
}

/** Khử nhiễu dấu phẩy động của số lượng (0.3 − 0.1 = 0.19999999999999998) mà vẫn giữ 15 chữ số có nghĩa */
function cleanQty(value: number): number {
  return Number(value.toPrecision(15));
}

/** Giá vốn bình quân: tối đa 8 chữ số lẻ, loại nhiễu dấu phẩy động */
function averagePrice(totalCost: number, quantity: number): number {
  return Number((totalCost / quantity).toFixed(8));
}

export async function createInvestment(formData: FormData) {
  const userId = await getUserId();
  const parsed = InvestmentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const { walletId, feeAmount, ...invData } = parsed.data;
  // Phí mua tính vào giá vốn
  const totalAmount = roundMoney(invData.quantity * invData.buyPrice + feeAmount);
  const avgPrice = averagePrice(totalAmount, invData.quantity);
  const boughtInstant = toInstant(invData.boughtAt);

  await db.transaction(async (tx: any) => {
    const created = await tx.orm.public.Investment.create({
      ...invData,
      targetPrice: invData.targetPrice ? String(invData.targetPrice) : null,
      quantity: String(invData.quantity),
      buyPrice: String(avgPrice),
      currentPrice: String(invData.buyPrice),
      boughtAt: boughtInstant,
      userId,
    });

    let walletTxId: string | null = null;

    // Nếu người dùng chọn Ví nguồn để trích tiền mua đầu tư
    if (walletId) {
      const wallet = await tx.orm.public.Wallet
        .where({ id: walletId, userId })
        .first();

      if (wallet) {
        const category = await getOrCreateInvestCategory(tx, userId);

        if (category) {
          const walletTx = await tx.orm.public.Transaction.create({
            amount: String(totalAmount),
            type: "EXPENSE",
            categoryId: category.id,
            note: `Mua mới ${invData.quantity.toLocaleString("vi-VN")} ${invData.name}${invData.ticker ? ` (${invData.ticker})` : ""}`,
            walletId: wallet.id,
            userId,
            recordedAt: boughtInstant,
          });
          walletTxId = walletTx.id;
        }
      }
    }

    // Ghi nhận InvestLog khởi tạo (BUY)
    if (created?.id) {
      await tx.orm.public.InvestLog.create({
        action: "BUY",
        quantity: String(invData.quantity),
        price: String(invData.buyPrice),
        feeAmount: feeAmount > 0 ? String(feeAmount) : null,
        recordedAt: boughtInstant,
        investmentId: created.id,
        txId: walletTxId,
      });
    }
  });

  revalidatePath("/investments");
  revalidatePath("/wallets");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function updateCurrentPrice(id: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = UpdatePriceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  await db.orm.public.Investment
    .where({ id, userId })
    .update({ currentPrice: String(parsed.data.currentPrice), priceUpdatedAt: toInstant(new Date()) });

  revalidatePath("/investments");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function addInvestLog(investmentId: string, formData: FormData) {
  const userId = await getUserId();
  const rawData = Object.fromEntries(formData);
  const parsed = InvestLogSchema.safeParse(rawData);
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const tradeQty = parsed.data.quantity;
  let newQty = 0;
  let walletName: string | null = null;
  const { feeAmount, taxAmount } = parsed.data;
  const gross = tradeQty * parsed.data.price;
  const isSell = parsed.data.action === "SELL";
  const totalAmount = roundMoney(isSell ? gross - feeAmount - taxAmount : gross + feeAmount);
  if (totalAmount <= 0) return { error: "Phí và thuế lớn hơn tiền bán" };

  // Đóng gói toàn bộ trong db.transaction để đảm bảo ACID:
  // Investment update + Transaction create + InvestLog create là một đơn vị nguyên tử.
  try {
    await db.transaction(async (tx: any) => {
      // Khóa khoản đầu tư rồi mới kiểm tra số lượng: 2 lệnh bán song song không thể bán quá số đang có
      const investment = await lockOwnedRow<any>(tx.orm.public.Investment, investmentId, userId);
      if (!investment) throw new ActionError("Không tìm thấy khoản đầu tư");
      const currentQty = Number(investment.quantity);
      if (parsed.data.action === "SELL" && tradeQty > currentQty) {
        throw new ActionError(`Số lượng bán (${tradeQty}) vượt quá số lượng đang có (${currentQty})`);
      }

      let walletTxId: string | null = null;
      let realizedPnl: number | null = null;

      if (parsed.data.action === "SELL") {
        // Lãi/lỗ đã chốt theo giá vốn bình quân tại thời điểm bán (giá vốn có thể đổi ở lần mua sau)
        realizedPnl = roundMoney(totalAmount - tradeQty * Number(investment.buyPrice));
        newQty = Math.max(0, cleanQty(currentQty - tradeQty));

        // Cập nhật số lượng còn lại của khoản đầu tư
        await tx.orm.public.Investment
          .where({ id: investmentId, userId })
          .update({ quantity: String(newQty) });

        // Nếu có chọn tài khoản nhận tiền
        if (parsed.data.walletId) {
          const wallet = await tx.orm.public.Wallet
            .where({ id: parsed.data.walletId, userId })
            .first();

          if (wallet) {
            walletName = wallet.name;

            // Tìm danh mục phù hợp (ưu tiên INVEST, sau đó INCOME)
            const category = await getOrCreateInvestCategory(tx, userId);

            if (category) {
              const walletTx = await tx.orm.public.Transaction.create({
                amount: String(totalAmount),
                type: "INCOME",
                categoryId: category.id,
                note: `Bán ${tradeQty.toLocaleString("vi-VN")} ${investment.name}${investment.ticker ? ` (${investment.ticker})` : ""}`,
                walletId: wallet.id,
                userId,
                recordedAt: toInstant(parsed.data.recordedAt),
              });
              walletTxId = walletTx.id;
            }
          }
        }
      } else {
        // BUY: Tăng số lượng và tính lại giá vốn trung bình
        const currentBuyPrice = Number(investment.buyPrice);
        const totalCost = currentQty * currentBuyPrice + totalAmount;
        newQty = cleanQty(currentQty + tradeQty);
        const newAvgPrice = averagePrice(totalCost, newQty);

        await tx.orm.public.Investment
          .where({ id: investmentId, userId })
          .update({
            quantity: String(newQty),
            buyPrice: String(newAvgPrice),
          });

        // Nếu có chọn tài khoản trích tiền mua đầu tư → tạo Transaction EXPENSE để trừ số dư ví
        if (parsed.data.walletId) {
          const wallet = await tx.orm.public.Wallet
            .where({ id: parsed.data.walletId, userId })
            .first();

          if (wallet) {
            walletName = wallet.name;

            const category = await getOrCreateInvestCategory(tx, userId);

            if (category) {
              const walletTx = await tx.orm.public.Transaction.create({
                amount: String(totalAmount),
                type: "EXPENSE",
                categoryId: category.id,
                note: `Mua thêm ${tradeQty.toLocaleString("vi-VN")} ${investment.name}${investment.ticker ? ` (${investment.ticker})` : ""}`,
                walletId: wallet.id,
                userId,
                recordedAt: toInstant(parsed.data.recordedAt),
              });
              walletTxId = walletTx.id;
            }
          }
        }
      }

      // Ghi nhật ký giao dịch
      await tx.orm.public.InvestLog.create({
        action: parsed.data.action,
        quantity: String(parsed.data.quantity),
        price: String(parsed.data.price),
        feeAmount: feeAmount > 0 ? String(feeAmount) : null,
        taxAmount: isSell && taxAmount > 0 ? String(taxAmount) : null,
        recordedAt: toInstant(parsed.data.recordedAt),
        investmentId,
        txId: walletTxId,
        realizedPnl: realizedPnl === null ? null : String(realizedPnl),
      });
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể ghi nhận giao dịch đầu tư") };
  }

  revalidatePath("/investments");
  revalidatePath("/wallets");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/reports");

  return {
    success: true,
    action: parsed.data.action,
    quantity: tradeQty,
    price: parsed.data.price,
    totalAmount,
    walletName,
    newQuantity: newQty,
  };
}

/** Lấy giá mới cho các khoản có chọn nguồn giá */
export async function refreshPrices(): Promise<{ error: string } | { updated: number; missing: string[] }> {
  const userId = await getUserId();
  try {
    const res = await updateInvestmentPrices(userId);
    revalidatePath("/investments");
    revalidatePath("/dashboard");
    return res;
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể cập nhật giá") };
  }
}

export async function updateInvestment(id: string, formData: FormData): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = EditInvestmentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { quantity, buyPrice, boughtAt, targetPrice, ticker, exchange, note, ...rest } = parsed.data;

  try {
    await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      if (!(await lockOwnedRow(orm.Investment, id, userId))) throw new ActionError("Không tìm thấy khoản đầu tư");
      const data: Record<string, unknown> = {
        ...rest,
        ticker: ticker || null,
        exchange: exchange || null,
        note: note || null,
        targetPrice: targetPrice ? String(targetPrice) : null,
      };

      if (quantity && buyPrice && boughtAt) {
        const logs = (await orm.InvestLog.where({ investmentId: id }).all()) as any[];
        const hasIncome = await orm.InvestIncome.select("id").where({ investmentId: id }).first();
        if (logs.length !== 1 || logs[0].action !== "BUY" || hasIncome) {
          throw new ActionError("Khoản này đã có thêm lệnh mua bán hoặc cổ tức nên không sửa được lệnh mua đầu tiên");
        }
        const total = roundMoney(quantity * buyPrice + Number(logs[0].feeAmount ?? 0));
        const at = toInstant(boughtAt);
        Object.assign(data, { quantity: String(quantity), buyPrice: String(averagePrice(total, quantity)), boughtAt: at });
        await orm.InvestLog.where({ id: logs[0].id }).update({ quantity: String(quantity), price: String(buyPrice), recordedAt: at });
        if (logs[0].txId) await orm.Transaction.where({ id: logs[0].txId, userId }).updateAndCount({ amount: String(total), recordedAt: at });
      }
      await orm.Investment.where({ id, userId }).update(data);
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể sửa khoản đầu tư") };
  }
  revalidateAll();
  return {};
}

const DIVIDEND_CATEGORY = "Cổ tức & Lãi đầu tư";

/** Cổ tức tiền mặt là thu nhập thật; cổ tức cổ phiếu tăng số lượng và giảm giá vốn, tổng vốn không đổi */
export async function addInvestIncome(investmentId: string, formData: FormData): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = InvestIncomeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const d = parsed.data;

  try {
    await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      const inv = await lockOwnedRow<any>(orm.Investment, investmentId, userId);
      if (!inv) throw new ActionError("Không tìm thấy khoản đầu tư");
      const recordedAt = toInstant(d.recordedAt);

      if (d.kind === "STOCK") {
        const oldQty = Number(inv.quantity);
        if (oldQty <= 0) throw new ActionError("Khoản này đã bán hết");
        const newQty = cleanQty(oldQty + d.quantity);
        await orm.Investment.where({ id: investmentId, userId }).update({
          quantity: String(newQty),
          buyPrice: String(averagePrice(oldQty * Number(inv.buyPrice), newQty)),
        });
        await orm.InvestIncome.create({ kind: "STOCK", quantity: String(d.quantity), recordedAt, investmentId });
        return;
      }

      const walletId = await ownedWalletId(t, userId, d.walletId);
      let txId: string | null = null;
      if (walletId) {
        const category = await orm.Category.upsert({
          create: { userId, name: DIVIDEND_CATEGORY, type: "INCOME", icon: "💹", color: "#0d9488" },
          update: {},
          conflictOn: { userId, name: DIVIDEND_CATEGORY },
        });
        const tx = await orm.Transaction.create({
          userId, walletId, recordedAt,
          amount: String(d.amount),
          type: "INCOME",
          categoryId: category.id,
          note: `Cổ tức ${inv.name}`,
        });
        txId = tx.id;
      }
      await orm.InvestIncome.create({ kind: "CASH", amount: String(d.amount), txId, recordedAt, investmentId });
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể ghi cổ tức") };
  }
  revalidateAll();
  return {};
}

export async function deleteInvestIncome(id: string): Promise<{ error?: string }> {
  const userId = await getUserId();
  try {
    await db.transaction(async (t: any) => {
      const orm = t.orm.public;
      const row = await orm.InvestIncome.where({ id }).first();
      const inv = row && (await lockOwnedRow<any>(orm.Investment, row.investmentId, userId));
      // Đọc lại sau khi khóa: bấm xóa hai lần chỉ trừ số lượng một lần
      if (!inv || !(await orm.InvestIncome.where({ id }).deleteAndCount())) throw new ActionError("Không tìm thấy khoản cổ tức");
      if (row.kind === "STOCK") {
        const newQty = cleanQty(Number(inv.quantity) - Number(row.quantity));
        if (newQty <= 0) throw new ActionError("Số cổ phiếu này đã được bán, không thể xóa cổ tức");
        await orm.Investment.where({ id: inv.id, userId }).update({
          quantity: String(newQty),
          buyPrice: String(averagePrice(Number(inv.quantity) * Number(inv.buyPrice), newQty)),
        });
      } else if (row.txId) {
        await trashTxWithEffects(t, row.txId, userId, { batch: newTrashBatch(), groupId: crypto.randomUUID() });
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa khoản cổ tức") };
  }
  revalidateAll();
  return {};
}

export async function saveAllocationTargets(rows: { assetType: string; percent: number }[]): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = AllocationSchema.safeParse(rows.filter((r) => r.percent > 0));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  try {
    await db.transaction(async (t: any) => {
      await t.orm.public.AllocationTarget.where({ userId }).deleteAndCount();
      if (parsed.data.length > 0) {
        await t.orm.public.AllocationTarget.createAndCount(parsed.data.map((r) => ({ userId, assetType: r.assetType, percent: String(r.percent) })));
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể lưu tỷ lệ") };
  }
  revalidatePath("/investments");
  return {};
}

/**
 * Xóa 1 khoản đầu tư trong transaction đang mở.
 * @param removeWalletTx chuyển các giao dịch ví đã sinh ra khi mua/bán vào thùng rác (hoàn lại số dư ví);
 *   false = giữ lại, tiền coi như vẫn đã chi/thu
 */
async function removeInvestment(t: any, id: string, userId: string, removeWalletTx: boolean): Promise<{ found: boolean; txRemoved: number }> {
  const inv = await lockOwnedRow<any>(t.orm.public.Investment, id, userId);
  if (!inv) return { found: false, txRemoved: 0 };

  let txRemoved = 0;
  if (removeWalletTx) {
    const batch = newTrashBatch();
    const logs = (await t.orm.public.InvestLog.select("id", "txId").where({ investmentId: id }).all()) as { txId: string | null }[];
    const incomes = (await t.orm.public.InvestIncome.select("txId").where({ investmentId: id }).all()) as { txId: string | null }[];
    for (const txId of new Set([...logs, ...incomes].map((l) => l.txId))) {
      if (txId && (await trashTxWithEffects(t, txId, userId, { batch, groupId: crypto.randomUUID() }))) txRemoved++;
    }
  }
  await t.orm.public.CashFlowSource.where({ userId, investmentId: id }).updateAndCount({ investmentId: null });
  await t.orm.public.Investment.where({ id, userId }).delete();
  return { found: true, txRemoved };
}

function revalidateAll() {
  for (const p of ["/investments", "/income", "/dashboard", "/wallets", "/transactions", "/reports"]) revalidatePath(p);
}

export async function deleteInvestment(id: string, options: { removeWalletTx?: boolean } = {}) {
  const userId = await getUserId();
  let txRemoved = 0;
  try {
    await db.transaction(async (t: any) => {
      const res = await removeInvestment(t, id, userId, options.removeWalletTx === true);
      if (!res.found) throw new ActionError("Không tìm thấy khoản đầu tư");
      txRemoved = res.txRemoved;
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa khoản đầu tư") };
  }
  revalidateAll();
  return { success: true as const, txRemoved };
}

export async function deleteInvestments(ids: string[]) {
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();

  let count = 0;
  await db.transaction(async (t: any) => {
    for (const id of new Set(ids)) {
      if ((await removeInvestment(t, id, userId, false)).found) count++;
    }
  });

  revalidateAll();
  return { success: true, count };
}
