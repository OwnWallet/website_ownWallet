"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { TX_LIST_COLUMNS } from "@/lib/tx-aggregates";
import {
  DebtSchema,
  DebtUpdateSchema,
  DebtPaymentSchema,
  DebtSplitSchema,
  SyncTransactionsAdvancedSchema,
} from "@/schemas/debt";
import { toInstant, formatDate, formatCurrency, serializeData } from "@/lib/utils";
import {
  isDebtCategory,
  DEBT_SKIP_SYNC_TAG,
  analyzeDebtTransaction,
  stripDebtSystemNotes,
} from "@/lib/debt-sync";
import { addMoney, subMoney } from "@/lib/money";
import {
  updateWithRetry,
  lockOwnedRow,
  lockUser,
  ActionError,
  actionErrorMessage,
  safeErrorMessage,
} from "@/lib/optimistic-update";
import {
  applyDebtSync,
  computeDebtStatus,
  getSyncedTxIds,
  reverseDebtLogsForTx,
} from "@/lib/debt-sync-db";

async function getUserId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

/** Số giao dịch nợ tối đa đọc mỗi lần đối soát */
const DEBT_SYNC_MAX_ROWS = 5000;

export async function createDebt(formData: FormData) {
  const userId = await getUserId();
  const parsed = DebtSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const occurredAt = toInstant(parsed.data.occurredAt ?? new Date());

  const initialNote = parsed.data.note?.trim() || (
    parsed.data.direction === "OWE"
      ? `Khởi tạo khoản vay ${formatCurrency(parsed.data.amount)} từ ${parsed.data.person}`
      : `Khởi tạo khoản cho ${parsed.data.person} vay ${formatCurrency(parsed.data.amount)}`
  );

  await db.transaction(async (tx: any) => {
    const debt = await tx.orm.public.Debt.create({
      person: parsed.data.person,
      amount: String(parsed.data.amount),
      direction: parsed.data.direction,
      priority: parsed.data.priority,
      dueDate: parsed.data.dueDate ? toInstant(parsed.data.dueDate) : null,
      note: parsed.data.note?.trim() || null,
      createdAt: occurredAt,
      userId,
    });

    // Ghi lịch sử: khởi tạo khoản nợ theo đúng ngày phát sinh
    await tx.orm.public.DebtLog.create({
      type: "INIT",
      amount: String(parsed.data.amount),
      note: initialNote,
      debtId: debt.id,
      recordedAt: occurredAt,
    });
  });

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/income");
  return { success: true };
}

export async function updateDebt(id: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = DebtUpdateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  try {
    // Đọc – so sánh – cập nhật nợ – ghi lịch sử trong cùng 1 transaction, trên dòng đã khóa,
    // để không ghi đè mất một lần trả nợ vừa ghi nhận ở nơi khác
    await db.transaction(async (tx: any) => {
      const debt = await lockOwnedRow<any>(tx.orm.public.Debt, id, userId);
      if (!debt) throw new ActionError("Không tìm thấy khoản nợ cần cập nhật");

      const newAmount = parsed.data.amount;
      const oldPaid = Number(debt.paidAmount || 0);
      const newPaid = parsed.data.paidAmount ?? oldPaid;
      // Hạ số nợ xuống dưới số đã trả (không gửi paidAmount) là thao tác có hộp xác nhận ở giao diện → coi như tất toán

      // Ghi lịch sử chỉnh sửa
      const changes = [];
      if (debt.person !== parsed.data.person) changes.push(`đổi tên "${debt.person}" -> "${parsed.data.person}"`);
      if (Number(debt.amount) !== newAmount) changes.push(`số tiền ${formatCurrency(Number(debt.amount))} -> ${formatCurrency(newAmount)}`);
      if (oldPaid !== newPaid) changes.push(`đã trả ${formatCurrency(oldPaid)} -> ${formatCurrency(newPaid)}`);
      if (debt.direction !== parsed.data.direction) changes.push(`chiều nợ -> ${parsed.data.direction === "OWE" ? "Tôi đi vay" : "Cho vay"}`);
      if (debt.priority !== parsed.data.priority) changes.push(`mức ưu tiên -> ${parsed.data.priority}`);

      const logNote = changes.length > 0
        ? `Cập nhật thông tin khoản nợ: ${changes.join(", ")}`
        : "Cập nhật thông tin khoản nợ";

      await tx.orm.public.Debt
        .where({ id, userId })
        .update({
          person: parsed.data.person,
          amount: String(newAmount),
          paidAmount: String(newPaid),
          direction: parsed.data.direction,
          priority: parsed.data.priority,
          dueDate: parsed.data.dueDate ? toInstant(parsed.data.dueDate) : null,
          // Loại bỏ các mệnh đề lịch sử hệ thống cũ (đã nằm trong DebtLog) để note không phình to
          note: stripDebtSystemNotes(parsed.data.note) || null,
          status: computeDebtStatus(newAmount, newPaid),
        });

      await tx.orm.public.DebtLog.create({
        type: "NOTE",
        amount: String(newAmount),
        note: logNote,
        debtId: id,
      });
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/income");
  return { success: true };
}

export async function recordPayment(id: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = DebtPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const debt = await db.orm.public.Debt.where({ id, userId }).first();
  if (!debt) return { error: "Không tìm thấy khoản nợ" };

  const FULLY_PAID = "Khoản nợ này đã được thanh toán đầy đủ, không thể ghi nhận thêm.";
  if (debt.status === "PAID") return { error: FULLY_PAID };

  const walletId = formData.get("walletId")?.toString();
  let walletName = "";
  let linkedTxId: string | null = null;
  const paidAt = toInstant(parsed.data.recordedAt ?? new Date());
  // Tính lại trong transaction trên dữ liệu mới nhất (an toàn khi bấm "Trả nợ" 2 lần)
  let cappedPayment = 0;
  let newPaid = 0;
  let totalAmount = Number(debt.amount);

  try {
    await db.transaction(async (tx: any) => {
      // 1. Cập nhật trạng thái nợ — cap số tiền trả tối đa bằng số còn lại
      const res = await updateWithRetry(tx.orm.public.Debt, { id, userId }, ["amount", "paidAmount"], (current: any) => {
        const remain = Math.max(0, subMoney(current.amount, current.paidAmount ?? 0));
        if (current.status === "PAID" || remain <= 0) throw new ActionError(FULLY_PAID);
        cappedPayment = Math.min(parsed.data.paidAmount, remain);
        newPaid = addMoney(current.paidAmount ?? 0, cappedPayment);
        totalAmount = Number(current.amount);
        const status: "PAID" | "PARTIAL" | "PENDING" =
          newPaid >= totalAmount ? "PAID" : newPaid > 0 ? "PARTIAL" : "PENDING";
        return { paidAmount: String(newPaid), status };
      });
      if (!res) throw new ActionError("Không tìm thấy khoản nợ");

      if (walletId) {
        const wallet = await tx.orm.public.Wallet.where({ id: walletId, userId }).first();
        if (wallet) {
          walletName = wallet.name;
          const isOwe = debt.direction === "OWE";

          // Tìm danh mục nợ tương ứng (fallback sang type DEBT). Nếu chưa có thì tạo mới —
          // KHÔNG bao giờ sửa trực tiếp Wallet.balance (đó là số dư đầu kỳ, sửa sẽ làm lệch
          // toàn bộ số dư lũy kế lịch sử). Mọi biến động số dư phải đi qua Transaction.
          const catName = isOwe ? "Nợ phải trả" : "Nợ phải thu";
          let category = await tx.orm.public.Category.where({ userId, name: catName }).first();
          if (!category) {
            category = await tx.orm.public.Category.where({ userId, type: "DEBT" }).first();
          }
          if (!category) {
            category = await tx.orm.public.Category.create({
              name: catName,
              type: "DEBT",
              color: isOwe ? "#b45309" : "#047857",
              icon: "🤝",
              userId,
            });
          }

          const createdTx = await tx.orm.public.Transaction.create({
            amount: String(cappedPayment),
            type: isOwe ? "EXPENSE" : "INCOME",
            note: parsed.data.note?.trim() || `${isOwe ? "Trả nợ cho" : "Thu nợ từ"} ${debt.person}`,
            recordedAt: paidAt,
            categoryId: category.id,
            walletId,
            userId,
          });
          linkedTxId = createdTx.id;
        }
      }

      if (parsed.data.interest > 0) {
        const isOwe = debt.direction === "OWE";
        const name = isOwe ? "Trả lãi" : "Thu lãi";
        const type = isOwe ? "EXPENSE" : "INCOME";
        const category = await tx.orm.public.Category.upsert({
          create: { userId, name, type, color: "#64748b", icon: "🧮" },
          update: {},
          conflictOn: { userId, name },
        });
        await tx.orm.public.Transaction.create({
          amount: String(parsed.data.interest),
          type,
          note: `${isOwe ? "Tiền lãi trả" : "Tiền lãi thu từ"} ${debt.person}`,
          recordedAt: paidAt,
          categoryId: category.id,
          walletId: walletName ? walletId : null,
          userId,
        });
      }

      const paymentNote =
        parsed.data.note?.trim() ||
        (debt.direction === "OWE"
          ? `Thanh toán ${formatCurrency(cappedPayment)} cho ${debt.person}${walletName ? ` qua ví ${walletName}` : ""}`
          : `Thu nợ ${formatCurrency(cappedPayment)} từ ${debt.person}${walletName ? ` vào ví ${walletName}` : ""}`);

      // 2. Ghi lịch sử thanh toán kèm txId nếu có
      await tx.orm.public.DebtLog.create({
        type: "PAYMENT",
        amount: String(cappedPayment),
        note: paymentNote,
        txId: linkedTxId,
        debtId: id,
        recordedAt: paidAt,
      });
      // Liên kết giao dịch được lưu ở DebtLog.txId — không nối tag vào Debt.note nữa
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/wallets");
  revalidatePath("/transactions");

  return {
    success: true,
    person: debt.person,
    direction: debt.direction,
    paidAmount: cappedPayment,
    newPaid,
    totalAmount,
    remainAmount: Math.max(0, subMoney(totalAmount, newPaid)),
    isCompleted: newPaid >= totalAmount,
  };
}

export async function deleteDebt(id: string) {
  const userId = await getUserId();
  await db.orm.public.Debt.where({ id, userId }).delete();
  revalidatePath("/debts");
  revalidatePath("/income");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function deleteDebts(ids: string[]) {
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();

  let count = 0;
  await db.transaction(async (t: any) => {
    for (const id of ids) {
      const debt = await t.orm.public.Debt.where({ id, userId }).first();
      if (!debt) continue;
      await t.orm.public.Debt.where({ id, userId }).delete();
      count++;
    }
  });

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  return { success: true, count };
}

export async function mergeDebt(
  debtId: string,
  additionalAmount: number,
  additionalNote?: string,
  walletId?: string,
  recordedAt?: string
) {
  const userId = await getUserId();
  // Server Action nhận tham số thô từ client → chặn cả NaN / Infinity / chuỗi
  if (typeof additionalAmount !== "number" || !Number.isFinite(additionalAmount) || additionalAmount <= 0) return { error: "Số tiền gộp phải lớn hơn 0" };

  const mergedAtDate = recordedAt ? new Date(recordedAt) : new Date();
  const mergedAt = toInstant(isNaN(mergedAtDate.getTime()) ? new Date() : mergedAtDate);

  const debt = await db.orm.public.Debt.where({ id: debtId, userId }).first();
  if (!debt) return { error: "Không tìm thấy khoản nợ cũ để gộp" };

  let newAmount = 0;
  let linkedTxId: string | null = null;

  try {
    // Giao dịch ví + cập nhật nợ + lịch sử phải cùng thành công hoặc cùng hủy
    await db.transaction(async (tx: any) => {
      if (walletId) {
        const wallet = await tx.orm.public.Wallet.where({ id: walletId, userId }).first();
        if (wallet) {
          const isOwe = debt.direction === "OWE";
          // OWE (vay thêm): Tiền vào ví -> INCOME
          // OWED (cho vay thêm): Tiền ra khỏi ví -> EXPENSE
          const catName = isOwe ? "Nợ phải trả" : "Nợ phải thu";
          let category = await tx.orm.public.Category.where({ userId, name: catName }).first();
          if (!category) {
            category = await tx.orm.public.Category.where({ userId, type: "DEBT" }).first();
          }
          if (!category) {
            category = await tx.orm.public.Category
              .where({ userId, type: isOwe ? "INCOME" : "EXPENSE" })
              .first();
          }

          if (category) {
            const created = await tx.orm.public.Transaction.create({
              amount: String(additionalAmount),
              type: isOwe ? "INCOME" : "EXPENSE",
              note: additionalNote?.trim() || `${isOwe ? "Vay thêm từ" : "Cho vay thêm"} ${debt.person}`,
              recordedAt: mergedAt,
              categoryId: category.id,
              walletId,
              userId,
            });
            linkedTxId = created.id;
          }
        }
      }

      // Cộng dồn an toàn khi có request đồng thời
      const res = await updateWithRetry(tx.orm.public.Debt, { id: debtId, userId }, ["amount", "paidAmount"], (current: any) => {
        newAmount = addMoney(current.amount, additionalAmount);
        const paid = Number(current.paidAmount ?? 0);
        const status: "PAID" | "PARTIAL" | "PENDING" =
          paid >= newAmount ? "PAID" : paid > 0 ? "PARTIAL" : "PENDING";
        return { amount: String(newAmount), status };
      });
      if (!res) throw new ActionError("Không tìm thấy khoản nợ cũ để gộp");

      // Ghi lịch sử: cộng dồn khoản nợ theo ngày phát sinh
      await tx.orm.public.DebtLog.create({
        type: "TOPUP",
        amount: String(additionalAmount),
        note: additionalNote?.trim()
          ? `Gộp thêm +${formatCurrency(additionalAmount)}: ${additionalNote.trim()}`
          : `Gộp thêm +${formatCurrency(additionalAmount)}`,
        txId: linkedTxId,
        debtId,
        recordedAt: mergedAt,
      });
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/wallets");
  revalidatePath("/transactions");
  return {
    success: true,
    newAmount,
    person: debt.person,
    direction: debt.direction,
  };
}

export async function getDebtSyncCandidates() {
  const userId = await getUserId();

  // Chỉ lấy giao dịch thuộc các danh mục nợ (lọc trong SQL) thay vì 2.000 giao dịch bất kỳ rồi lọc bằng JS —
  // trước đây giao dịch nợ cũ hơn 2.000 giao dịch gần nhất bị bỏ sót.
  const userCategories = (await db.orm.public.Category
    .select("id", "name", "type")
    .where((c) => c.userId.eq(userId))
    .all()) as { id: string; name: string; type: string }[];
  const debtCategoryIds = userCategories.filter((c) => isDebtCategory(c)).map((c) => c.id);

  const [rawTxs, rawDebts] = await Promise.all([
    debtCategoryIds.length === 0
      ? Promise.resolve([])
      : db.orm.public.Transaction
          .select(...TX_LIST_COLUMNS)
          .where((t) => t.userId.eq(userId))
          .where((t: any) => t.categoryId.in(debtCategoryIds))
          .include("category", (cat) => cat)
          .orderBy((t) => t.recordedAt.desc())
          .limit(DEBT_SYNC_MAX_ROWS)
          .all(),
    db.orm.public.Debt
      .where((d) => d.userId.eq(userId))
      .orderBy((d) => d.createdAt.desc())
      .all(),
  ]);

  const transactions = serializeData(rawTxs);
  const debts = serializeData(rawDebts);

  // Lọc các giao dịch thuộc danh mục Vay / Cho vay / Nợ, loại trừ giao dịch đã skip sync
  const debtTxs = transactions.filter(
    (t: any) => isDebtCategory(t.category) && !t.note?.includes(DEBT_SKIP_SYNC_TAG)
  );

  // Sắp xếp các giao dịch theo thứ tự thời gian tăng dần (ASC) để xử lý nhân quả:
  // Khoản tạo nợ hoặc gộp nợ phát sinh trước phải được đối soát trước các khoản trả nợ phát sinh sau
  debtTxs.sort(
    (a: any, b: any) =>
      new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
  );

  // Nguồn chính: DebtLog.txId (+ tag cũ trong Debt.note để tương thích ngược)
  const syncedTxIds = await getSyncedTxIds(db, userId);


  const activeDebts = debts.filter((d: any) => d.status !== "PAID");

  const candidates: Array<{
    txId: string;
    amount: number;
    recordedAt: string;
    type: "INCOME" | "EXPENSE";
    categoryName: string;
    categoryType: string;
    note: string;
    person: string;
    direction: "OWE" | "OWED";
    isDuplicate: boolean;
    isRepayment: boolean;
    actionType: "MERGE" | "CREATE" | "PAYMENT" | "DUPLICATE";
    targetDebtId?: string;
    targetDebtPerson?: string;
    targetDebtCurrentAmount?: number;
    targetDebtNewAmount?: number;
    targetDebtPaidAmount?: number;
    targetDebtNewPaidAmount?: number;
    personIsFallback: boolean;
  }> = [];

  let toCreateCount = 0;
  const toMergeCount = 0;
  let toPaymentCount = 0;
  let duplicateCount = 0;
  let toCreateAmount = 0;
  const toMergeAmount = 0;
  let toPaymentAmount = 0;

  // Map tích lũy số tiền gộp preview
  const batchMergeAccumulator = new Map<string, number>();
  // Map tích lũy số tiền trả preview
  const batchPaymentAccumulator = new Map<string, number>();

  for (const t of debtTxs) {
    const amount = Number(t.amount);
    const analysis = analyzeDebtTransaction(t.category, t.type, t.note);
    const direction = analysis.direction;
    const isRepayment = analysis.isRepayment;
    const person = (analysis.person || `Đối tác (${formatDate(t.recordedAt)})`).trim();
    const personIsFallback = analysis.personIsFallback;
    const cleanNote = analysis.cleanNote;

    // BUG-1: Dùng syncedTxIds (tag chuẩn) + backward compat với tag cũ trên Transaction.note
    // Chỉ coi là trùng khi còn liên kết thật (DebtLog / tag cũ). Giao dịch có dấu "[Đã vào sổ nợ]"
    // nhưng khoản nợ đã bị xóa sẽ được phép đồng bộ lại.
    const isDup = syncedTxIds.has(t.id);

    if (isDup) {
      duplicateCount++;
      candidates.push({
        txId: t.id,
        amount,
        recordedAt: new Date(t.recordedAt).toISOString(),
        type: t.type,
        categoryName: t.category?.name || "Nợ",
        categoryType: t.category?.type || "DEBT",
        note: cleanNote || t.note || "",
        person,
        direction,
        isDuplicate: true,
        isRepayment,
        actionType: "DUPLICATE",
        personIsFallback,
      });
      continue;
    }

    // Đối chiếu với sổ nợ: kiểm tra đã có khoản nợ cùng người và cùng chiều chưa
    const matchedDebt = activeDebts.find(
      (d: any) =>
        d.direction === direction &&
        d.person?.trim().toLowerCase() === person.toLowerCase()
    );

    if (isRepayment && matchedDebt) {
      toPaymentCount++;
      toPaymentAmount += amount;

      const alreadyPaidAccumulated = batchPaymentAccumulator.get(matchedDebt.id) ?? 0;
      const previewPaidBase = Number(matchedDebt.paidAmount || 0) + alreadyPaidAccumulated;
      const previewNewPaid = Math.min(Number(matchedDebt.amount), previewPaidBase + amount);
      batchPaymentAccumulator.set(matchedDebt.id, alreadyPaidAccumulated + amount);

      candidates.push({
        txId: t.id,
        amount,
        recordedAt: new Date(t.recordedAt).toISOString(),
        type: t.type,
        categoryName: t.category?.name || "Nợ",
        categoryType: t.category?.type || "DEBT",
        note: cleanNote || t.note || "",
        person: matchedDebt.person,
        direction,
        isDuplicate: false,
        isRepayment: true,
        actionType: "PAYMENT",
        targetDebtId: matchedDebt.id,
        targetDebtPerson: matchedDebt.person,
        targetDebtCurrentAmount: Number(matchedDebt.amount),
        targetDebtPaidAmount: previewPaidBase,
        targetDebtNewPaidAmount: previewNewPaid,
        personIsFallback,
      });
    } else if (!isRepayment && matchedDebt) {
      // Gộp nợ là tùy chọn: mặc định TẠO MỚI, chỉ gợi ý khoản nợ cũ cùng người để người dùng tự chọn gộp
      toCreateCount++;
      toCreateAmount += amount;

      // Tính targetDebtNewAmount dựa trên base amount + tất cả Tx đã gộp trước trong batch
      const alreadyAccumulated = batchMergeAccumulator.get(matchedDebt.id) ?? 0;
      const previewBase = Number(matchedDebt.amount) + alreadyAccumulated;
      const previewNew = previewBase + amount;
      batchMergeAccumulator.set(matchedDebt.id, alreadyAccumulated + amount);

      candidates.push({
        txId: t.id,
        amount,
        recordedAt: new Date(t.recordedAt).toISOString(),
        type: t.type,
        categoryName: t.category?.name || "Nợ",
        categoryType: t.category?.type || "DEBT",
        note: cleanNote || t.note || "",
        person: matchedDebt.person,
        direction,
        isDuplicate: false,
        isRepayment: false,
        actionType: "CREATE",
        targetDebtId: matchedDebt.id,
        targetDebtPerson: matchedDebt.person,
        targetDebtCurrentAmount: previewBase,
        targetDebtNewAmount: previewNew,
        personIsFallback,
      });
    } else {
      toCreateCount++;
      toCreateAmount += amount;
      candidates.push({
        txId: t.id,
        amount,
        recordedAt: new Date(t.recordedAt).toISOString(),
        type: t.type,
        categoryName: t.category?.name || "Nợ",
        categoryType: t.category?.type || "DEBT",
        note: cleanNote || t.note || "",
        person,
        direction,
        isDuplicate: false,
        isRepayment,
        actionType: "CREATE",
        personIsFallback,
      });
    }
  }

  // BUG-5: Thông báo nếu kết quả bị giới hạn
  const isLimited = transactions.length >= DEBT_SYNC_MAX_ROWS;

  // Đảo ngược lại để UI hiển thị các giao dịch mới nhất ở trên đầu
  candidates.reverse();

  return {
    candidates,
    summary: {
      totalFound: debtTxs.length,
      toCreateCount,
      toMergeCount,
      toPaymentCount,
      duplicateCount,
      toCreateAmount,
      toMergeAmount,
      toPaymentAmount,
      totalActionableAmount: toCreateAmount + toMergeAmount + toPaymentAmount,
      isLimited,
    },
    activeDebts: activeDebts.map((d: any) => ({
      id: d.id,
      person: d.person,
      amount: Number(d.amount),
      paidAmount: Number(d.paidAmount || 0),
      direction: d.direction as "OWE" | "OWED",
      status: d.status,
      note: d.note,
    })),
  };
}

export async function syncTransactionsToDebts(txIds: string[]) {
  if (!txIds || txIds.length === 0) {
    return { error: "Vui lòng chọn ít nhất một giao dịch để đồng bộ" };
  }

  const userId = await getUserId();

  const rawTxs = await db.orm.public.Transaction
    .select(...TX_LIST_COLUMNS)
    .where((t) => t.userId.eq(userId))
    .where((t) => t.id.in(txIds))
    .include("category", (cat) => cat)
    .orderBy((t) => t.recordedAt.asc())
    .all();

  const transactions = serializeData(rawTxs);
  if (transactions.length === 0) {
    return { error: "Không tìm thấy giao dịch hợp lệ" };
  }

  let createdCount = 0;
  let mergedCount = 0;
  let duplicateCount = 0;
  let totalAmount = 0;

  await db.transaction(async (tx: any) => {
    // Xếp hàng theo người dùng rồi mới đọc danh sách đã đồng bộ → 2 lần bấm không ghi trùng
    await lockUser(tx, userId);
    const syncedTxIds = await getSyncedTxIds(tx, userId);
    // Xử lý theo thứ tự thời gian tăng dần để khoản trả nợ sau khớp với khoản vay trước
    for (const t of transactions) {
      if (syncedTxIds.has(t.id)) {
        duplicateCount++;
        continue;
      }

      const amount = Number(t.amount);
      const analysis = analyzeDebtTransaction(t.category, t.type, t.note);
      const person = (analysis.person || `Đối tác (${formatDate(t.recordedAt)})`).trim();

      // Đồng bộ nhanh: khoản vay luôn tạo khoản nợ MỚI (không tự động gộp).
      // Khoản trả nợ được ghi vào khoản chưa tất toán cũ nhất của cùng người.
      const result = await applyDebtSync(tx, {
        userId,
        txId: t.id,
        amount,
        recordedAt: new Date(t.recordedAt),
        direction: analysis.direction,
        isRepayment: analysis.isRepayment,
        person,
        mode: "NEW",
      });

      syncedTxIds.add(t.id);
      if (result.action === "PAYMENT") mergedCount++;
      else createdCount++;
      totalAmount += amount;
    }
  });

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");

  return {
    success: true,
    createdCount,
    mergedCount,
    duplicateCount,
    totalAmount,
  };
}

/**
 * BUG-6: Xóa liên kết đồng bộ của một txId khỏi tất cả Debt records.
 * Dùng khi người dùng muốn "hủy đồng bộ" để có thể re-sync lại.
 */
export async function unlinkTxFromDebts(txId: string) {
  const userId = await getUserId();

  // Đảm bảo giao dịch thuộc quyền sở hữu của user
  const ownedTx = await db.orm.public.Transaction.where({ id: txId, userId }).first();
  if (!ownedTx) return { error: "Không tìm thấy giao dịch" };

  let unlinkedCount = 0;
  await db.transaction(async (tx: any) => {
    await lockUser(tx, userId);
    unlinkedCount = (await tx.orm.public.DebtLog.where({ txId }).all()).length;
    // Hoàn tác số tiền đã cộng / đã trả trên khoản nợ và xóa DebtLog liên kết
    await reverseDebtLogsForTx(tx, txId, userId);

    // Gỡ dấu "[Đã vào sổ nợ]" cũ trên giao dịch để có thể đồng bộ lại
    if (ownedTx.note?.includes("[Đã vào sổ nợ]")) {
      await tx.orm.public.Transaction
        .where({ id: txId, userId })
        .update({ note: ownedTx.note.replace("[Đã vào sổ nợ]", "").trim() || null });
    }
  });

  revalidatePath("/debts");
  revalidatePath("/transactions");
  return { success: true, unlinkedCount };
}

// ─────────────────────────────────────────────────────────────────
// Lấy lịch sử (DebtLog) của một khoản nợ, kèm thông tin giao dịch liên kết
// ─────────────────────────────────────────────────────────────────
export async function getDebtLogs(debtId: string) {
  const userId = await getUserId();

  // Verify ownership
  const debt = await db.orm.public.Debt.where({ id: debtId, userId }).first();
  if (!debt) return { error: "Không tìm thấy khoản nợ" };

  const rawLogs = await db.orm.public.DebtLog
    .where((l) => l.debtId.eq(debtId))
    .orderBy((l) => l.recordedAt.asc())
    .all();

  const serializedLogs = serializeData(rawLogs);

  // Collect txIds to enrich
  const txIds = serializedLogs
    .map((l: any) => l.txId)
    .filter(Boolean) as string[];

  const txMap: Record<string, any> = {};
  if (txIds.length > 0) {
    try {
      // Performance: filter bằng id.in(txIds) thay vì full-table scan toàn bộ Transaction của user
      const rawTxs = await db.orm.public.Transaction
        .select(...TX_LIST_COLUMNS)
        .where((t) => t.userId.eq(userId))
        .where((t) => t.id.in(txIds))
        .include("category", (cat) => cat)
        .all();
      const allTxs = serializeData(rawTxs);
      for (const tx of allTxs) {
        txMap[tx.id] = {
          id: tx.id,
          amount: Number(tx.amount),
          note: tx.note ?? null,
          type: tx.type,
          recordedAt: tx.recordedAt,
          category: tx.category
            ? { name: tx.category.name, icon: tx.category.icon ?? null, color: tx.category.color }
            : null,
        };
      }
    } catch (err) {
      console.error("[getDebtLogs] Failed to enrich with tx data:", err);
    }
  }

  // Merge tx info into logs
  const enrichedLogs = serializedLogs.map((log: any) => ({
    ...log,
    tx: log.txId ? (txMap[log.txId] ?? null) : null,
  }));

  return {
    success: true,
    debtPerson: debt.person,
    debtDirection: debt.direction,
    debtAmount: Number(debt.amount),
    debtPaidAmount: Number(debt.paidAmount),
    logs: enrichedLogs,
  };
}

export async function dismissDebtSyncCandidate(txId: string) {
  const userId = await getUserId();
  const tx = await db.orm.public.Transaction.where({ id: txId, userId }).first();
  if (!tx) return { error: "Không tìm thấy giao dịch" };

  // Guard: tránh append tag trùng lặp nếu đã bị bỏ qua trước đó
  if (tx.note?.includes(DEBT_SKIP_SYNC_TAG)) {
    return { success: true };
  }

  const updatedNote = tx.note ? `${tx.note} ${DEBT_SKIP_SYNC_TAG}` : DEBT_SKIP_SYNC_TAG;
  await db.orm.public.Transaction
    .where({ id: txId, userId })
    .update({ note: updatedNote });

  revalidatePath("/debts");
  return { success: true };
}

export async function dismissDebtSyncCandidates(txIds: string[]) {
  if (!txIds || txIds.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();
  let count = 0;
  await db.transaction(async (t: any) => {
    for (const id of txIds) {
      const tx = await t.orm.public.Transaction.where({ id, userId }).first();
      if (!tx) continue;
      // Guard: tránh append tag trùng lặp
      if (tx.note?.includes(DEBT_SKIP_SYNC_TAG)) continue;
      const updatedNote = tx.note ? `${tx.note} ${DEBT_SKIP_SYNC_TAG}` : DEBT_SKIP_SYNC_TAG;
      await t.orm.public.Transaction.where({ id, userId }).update({ note: updatedNote });
      count++;
    }
  });
  revalidatePath("/debts");
  return { success: true, count };
}

export interface SyncItemConfig {
  txId: string;
  actionType: "CREATE" | "MERGE" | "PAYMENT";
  person: string;
  direction: "OWE" | "OWED";
  targetDebtId?: string;
}

export async function syncTransactionsToDebtsAdvanced(items: SyncItemConfig[]) {
  const parsed = SyncTransactionsAdvancedSchema.safeParse(items);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Dữ liệu đồng bộ không hợp lệ" };
  }
  const validItems = parsed.data;
  const userId = await getUserId();

  const rawTxs = await db.orm.public.Transaction
    .select(...TX_LIST_COLUMNS)
    .where((t) => t.userId.eq(userId))
    .where((t) => t.id.in(validItems.map((i) => i.txId)))
    .include("category", (cat) => cat)
    .all();
  const allTxs = serializeData(rawTxs);
  const txMap = new Map<string, any>(allTxs.map((t: any) => [t.id, t]));

  // Sắp xếp các mục đồng bộ theo thứ tự thời gian giao dịch ASC để đảm bảo quan hệ nhân quả
  validItems.sort((a, b) => {
    const tA = txMap.get(a.txId)?.recordedAt ? new Date(txMap.get(a.txId).recordedAt).getTime() : 0;
    const tB = txMap.get(b.txId)?.recordedAt ? new Date(txMap.get(b.txId).recordedAt).getTime() : 0;
    return tA - tB;
  });

  let createdCount = 0;
  let mergedCount = 0;
  let paymentCount = 0;
  let totalAmount = 0;

  try {
    await db.transaction(async (tx: any) => {
      // Xếp hàng theo người dùng rồi mới đọc danh sách đã đồng bộ → 2 lần bấm không ghi trùng
      await lockUser(tx, userId);
      const syncedTxIds = await getSyncedTxIds(tx, userId);
      for (const item of validItems) {
        const t = txMap.get(item.txId);
        if (!t) continue;
        // Chống đồng bộ trùng lặp
        if (syncedTxIds.has(t.id)) continue;

        const amount = Number(t.amount);
        const person = (item.person || "").trim() || `Đối tác (${formatDate(t.recordedAt)})`;
        const recordedAt = new Date(t.recordedAt);

        if (item.actionType === "MERGE" && !item.targetDebtId) continue;
        if (item.actionType === "PAYMENT" && !item.targetDebtId) continue;

        const result = await applyDebtSync(tx, {
          userId,
          txId: t.id,
          amount,
          recordedAt,
          direction: item.direction,
          isRepayment: item.actionType === "PAYMENT",
          person,
          mode: item.actionType === "MERGE" ? "MERGE" : "NEW",
          targetDebtId: item.targetDebtId ?? null,
        });

        syncedTxIds.add(t.id);
        if (result.action === "MERGE") mergedCount++;
        else if (result.action === "PAYMENT") paymentCount++;
        else createdCount++;
        totalAmount += amount;
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể đồng bộ giao dịch vào sổ nợ") };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return {
    success: true,
    createdCount,
    mergedCount,
    paymentCount,
    totalAmount,
  };
}

/**
 * Lõi tách nợ — chạy trong transaction, trên khoản nợ gốc ĐÃ KHÓA (lockOwnedRow).
 * Tổng (gốc + khoản tách) luôn bằng số nợ ban đầu.
 */
async function splitLockedDebt(
  tx: any,
  debt: any,
  userId: string,
  splitAmount: number,
  opts: { newPerson?: string; childNote: string; initNote: string; parentNote: (person: string) => string; dueDate?: Date; txId?: string | null }
) {
  // Guard: không cho phép tách khoản nợ đã tất toán
  if (debt.status === "PAID") throw new ActionError("Không thể tách khoản nợ đã được thanh toán đầy đủ.");

  const parentAmount = Number(debt.amount);
  const parentPaid = Number(debt.paidAmount || 0);
  const parentRemain = Math.max(0, subMoney(parentAmount, parentPaid));

  if (splitAmount >= parentAmount) {
    throw new ActionError(
      `Số tiền tách (${formatCurrency(splitAmount)}) phải nhỏ hơn tổng nợ hiện tại (${formatCurrency(parentAmount)})`
    );
  }
  // Bất biến: số tiền tách không được vượt quá số nợ chưa trả để tránh sai lệch toán học
  if (splitAmount > parentRemain) {
    throw new ActionError(
      `Số tiền tách (${formatCurrency(splitAmount)}) vượt quá số nợ còn lại chưa trả (${formatCurrency(parentRemain)}). Vui lòng trả bớt nợ trước.`
    );
  }

  const newParentAmount = subMoney(parentAmount, splitAmount);
  const targetPerson = (opts.newPerson || "").trim() || debt.person;

  const child = await tx.orm.public.Debt.create({
    person: targetPerson,
    amount: String(splitAmount),
    paidAmount: "0",
    direction: debt.direction,
    status: "PENDING",
    priority: debt.priority,
    dueDate: opts.dueDate ? toInstant(opts.dueDate) : null,
    note: opts.childNote,
    userId,
  });
  await tx.orm.public.DebtLog.create({
    type: "INIT",
    amount: String(splitAmount),
    note: opts.initNote,
    txId: opts.txId ?? null,
    debtId: child.id,
  });
  await tx.orm.public.DebtLog.create({
    type: "NOTE",
    amount: String(splitAmount),
    note: opts.parentNote(targetPerson),
    debtId: debt.id,
  });
  await tx.orm.public.Debt.where({ id: debt.id, userId }).update({
    amount: String(newParentAmount),
    status: computeDebtStatus(newParentAmount, parentPaid),
  });

  return { childDebtId: child.id as string, newParentAmount };
}

export async function splitDebtByLog(debtId: string, logId: string, newPerson?: string) {
  const userId = await getUserId();

  let result: { childDebtId: string; newParentAmount: number };
  try {
    result = await db.transaction(async (tx: any) => {
      const debt = await lockOwnedRow<any>(tx.orm.public.Debt, debtId, userId);
      if (!debt) throw new ActionError("Không tìm thấy khoản nợ gốc");

      // Đọc log SAU khi khóa khoản nợ: lần bấm thứ 2 sẽ thấy log đã được tách đi
      const log = await tx.orm.public.DebtLog.where({ id: logId, debtId }).first();
      if (!log) throw new ActionError("Không tìm thấy lịch sử gộp nợ");
      if (log.type !== "TOPUP") throw new ActionError("Chỉ có thể tách khoản đã được gộp thêm (TOPUP)");

      const splitAmount = Number(log.amount);
      const res = await splitLockedDebt(tx, debt, userId, splitAmount, {
        newPerson,
        childNote: `Tách từ khoản nợ của ${debt.person}${log.note ? ` (${log.note})` : ""}`,
        initNote: `Khởi tạo do tách từ khoản nợ của ${debt.person}${log.note ? `: ${log.note}` : ""}`,
        parentNote: (person) => `Đã tách khoản gộp ${formatCurrency(splitAmount)} sang khoản nợ riêng của ${person}`,
        txId: log.txId || null,
      });
      // Log TOPUP đã chuyển thành log INIT của khoản nợ mới
      await tx.orm.public.DebtLog.where({ id: logId, debtId }).delete();
      return res;
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể tách khoản nợ") };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  return { success: true, ...result };
}

export async function splitDebtByAmount(
  debtId: string,
  splitAmount: number,
  newPerson?: string,
  note?: string,
  dueDate?: string
) {
  const parsed = DebtSplitSchema.safeParse({
    splitAmount,
    person: newPerson,
    note,
    dueDate,
  });
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstErr = Object.values(fieldErrors).flat()[0] || "Dữ liệu không hợp lệ";
    return { error: firstErr };
  }
  const data = parsed.data;
  const userId = await getUserId();

  let result: { childDebtId: string; newParentAmount: number };
  try {
    result = await db.transaction(async (tx: any) => {
      const debt = await lockOwnedRow<any>(tx.orm.public.Debt, debtId, userId);
      if (!debt) throw new ActionError("Không tìm thấy khoản nợ gốc");
      const customNote = data.note?.trim();
      return splitLockedDebt(tx, debt, userId, data.splitAmount, {
        newPerson: data.person,
        childNote: customNote || `Tách số tiền từ khoản nợ của ${debt.person}`,
        initNote: customNote || `Tạo do tách từ khoản nợ của ${debt.person}`,
        parentNote: (person) => `Đã tách số tiền ${formatCurrency(data.splitAmount)} sang khoản nợ riêng của ${person}`,
        dueDate: data.dueDate,
      });
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể tách khoản nợ") };
  }

  revalidatePath("/debts");
  revalidatePath("/dashboard");
  return { success: true, ...result };
}
