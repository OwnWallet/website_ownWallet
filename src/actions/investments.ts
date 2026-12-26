"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toCents, fromCents } from "@/lib/money";
import { toInstant } from "@/lib/utils";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { deleteEvidence } from "@/lib/evidence-storage";
import { deleteTxWithEffects } from "@/lib/tx-effects";
import {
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

export async function createInvestment(formData: FormData) {
  const userId = await getUserId();
  const parsed = InvestmentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const { walletId, ...invData } = parsed.data;
  const totalAmount = roundMoney(invData.quantity * invData.buyPrice);
  const boughtInstant = toInstant(invData.boughtAt);

  await db.transaction(async (tx: any) => {
    const created = await tx.orm.public.Investment.create({
      ...invData,
      targetPrice: invData.targetPrice ? String(invData.targetPrice) : null,
      quantity: String(invData.quantity),
      buyPrice: String(invData.buyPrice),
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
    .update({ currentPrice: String(parsed.data.currentPrice) });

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
  const totalAmount = roundMoney(tradeQty * parsed.data.price);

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
        realizedPnl = roundMoney(tradeQty * (parsed.data.price - Number(investment.buyPrice)));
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
        const totalCost = currentQty * currentBuyPrice + tradeQty * parsed.data.price;
        newQty = cleanQty(currentQty + tradeQty);
        // Giá vốn trung bình: giữ tối đa 8 chữ số lẻ, loại nhiễu dấu phẩy động
        const newAvgPrice = Number((newQty > 0 ? totalCost / newQty : parsed.data.price).toFixed(8));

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


/**
 * Xóa 1 khoản đầu tư trong transaction đang mở.
 * @param removeWalletTx xóa luôn các giao dịch ví đã sinh ra khi mua/bán (hoàn lại số dư ví);
 *   false = giữ lại, tiền coi như vẫn đã chi/thu
 */
async function removeInvestment(t: any, id: string, userId: string, removeWalletTx: boolean, removedEvidence: (string | null)[] = []): Promise<{ found: boolean; txRemoved: number }> {
  const inv = await lockOwnedRow<any>(t.orm.public.Investment, id, userId);
  if (!inv) return { found: false, txRemoved: 0 };

  let txRemoved = 0;
  if (removeWalletTx) {
    const logs = (await t.orm.public.InvestLog.select("id", "txId").where({ investmentId: id }).all()) as { txId: string | null }[];
    for (const txId of new Set(logs.map((l) => l.txId))) {
      if (txId && (await deleteTxWithEffects(t, txId, userId, removedEvidence))) txRemoved++;
    }
  }
  await t.orm.public.CashFlowSource.where({ userId, investmentId: id }).updateAndCount({ investmentId: null });
  await t.orm.public.Investment.where({ id, userId }).delete();
  return { found: true, txRemoved };
}

function revalidateAfterDelete() {
  for (const p of ["/investments", "/income", "/dashboard", "/wallets", "/transactions", "/reports"]) revalidatePath(p);
}

export async function deleteInvestment(id: string, options: { removeWalletTx?: boolean } = {}) {
  const userId = await getUserId();
  let txRemoved = 0;
  const removedEvidence: (string | null)[] = [];
  try {
    await db.transaction(async (t: any) => {
      const res = await removeInvestment(t, id, userId, options.removeWalletTx === true, removedEvidence);
      if (!res.found) throw new ActionError("Không tìm thấy khoản đầu tư");
      txRemoved = res.txRemoved;
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể xóa khoản đầu tư") };
  }
  await deleteEvidence(userId, removedEvidence);
  revalidateAfterDelete();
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

  revalidateAfterDelete();
  return { success: true, count };
}
