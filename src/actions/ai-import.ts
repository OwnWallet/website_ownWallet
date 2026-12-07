"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toDate, toInstant } from "@/lib/utils";
import { toCents } from "@/lib/money";
import { ConfirmImportSchema } from "@/schemas/ai-import";
import { revalidatePath } from "next/cache";
import { collectCorrections } from "@/lib/category-rules";
import { upsertCategoryRules, reinforceCategoryRules } from "@/lib/category-rules-db";
import { TRANSFER_CATEGORY_NAME, TRANSFER_PREFIX } from "@/lib/finance";
import { getOrCreateTransferCategory } from "@/lib/transfer-category";
import { formatTransactionNote } from "@/lib/constants";

export interface ImportResult {
  success: boolean;
  imported: number;
  /** Số quy tắc phân loại mới học được từ các lần sửa danh mục */
  learnedRules?: number;
  /** Số vế đối ứng (phía tài khoản còn lại của chuyển khoản) được tạo thêm */
  counterpartCreated?: number;
  /** Số vế đối ứng đã có sẵn nên không tạo lại */
  counterpartMatched?: number;
  error?: string;
}

/** Cửa sổ thời gian để coi một giao dịch có sẵn là vế đối ứng (ngân hàng và thẻ ghi sổ lệch 1–2 ngày). */
const MIRROR_MATCH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Bulk-insert các giao dịch sau khi user xem xét và confirm.
 * Tự động tạo category mới nếu chưa tồn tại.
 */
export async function confirmAiImport(
  rawPayload: unknown
): Promise<ImportResult> {
  // ── Auth ──
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, imported: 0, error: "Chưa đăng nhập." };
  }
  const userId = session.user.id;

  // ── Validate payload ──
  const parsed = ConfirmImportSchema.safeParse(rawPayload);
  if (!parsed.success) {
    // Thông báo dễ hiểu thay vì JSON lỗi thô của Zod
    const rows = new Set<number>();
    let missingCategory = 0;
    for (const issue of parsed.error.issues) {
      if (issue.path[0] === "transactions" && typeof issue.path[1] === "number") {
        rows.add(issue.path[1] + 1);
        if (issue.path[2] === "categoryName") missingCategory++;
      }
    }
    const rowList = [...rows].slice(0, 5).join(", ") + (rows.size > 5 ? "…" : "");
    return {
      success: false,
      imported: 0,
      error:
        missingCategory > 0
          ? `Có ${missingCategory} giao dịch chưa chọn danh mục (dòng ${rowList}). Vui lòng chọn danh mục rồi thử lại.`
          : rows.size > 0
          ? `Dữ liệu giao dịch không hợp lệ ở dòng ${rowList}.`
          : parsed.error.issues[0]?.message || "Dữ liệu không hợp lệ.",
    };
  }

  const { walletId } = parsed.data;
  // Dòng chọn danh mục "Chuyển khoản nội bộ" cũng là chuyển khoản, để luôn được loại khỏi tổng thu/chi.
  const transactions = parsed.data.transactions.map((t) => {
    const isTransfer =
      t.isTransfer || t.categoryName.trim().toLowerCase() === TRANSFER_CATEGORY_NAME.toLowerCase();
    return isTransfer ? { ...t, isTransfer: true, categoryName: TRANSFER_CATEGORY_NAME } : { ...t, isTransfer: false };
  });
  const regularTransactions = transactions.filter((t) => !t.isTransfer);

  // Kiểm tra quyền sở hữu ví nếu có truyền walletId để chống IDOR
  let validatedWalletId: string | null = null;
  let sourceWalletName = "tài khoản khác";
  if (walletId) {
    const wallet = await db.orm.public.Wallet.where({ id: walletId, userId }).first();
    if (!wallet) {
      return { success: false, imported: 0, error: "Ví được chọn không tồn tại hoặc không thuộc quyền sở hữu." };
    }
    validatedWalletId = wallet.id;
    sourceWalletName = wallet.name;
  }

  // ── Lấy toàn bộ categories của user ──
  const existingCategories = await db.orm.public.Category
    .select("id", "name")
    .where({ userId })
    .all();

  const categoryMap = new Map<string, string>(
    existingCategories.map((c: { id: string; name: string }) => [c.name.toLowerCase(), c.id])
  );

  // ── Danh mục chuyển khoản nội bộ (một danh mục dùng chung cho cả chiều vào / ra) ──
  const firstTransfer = transactions.find((t) => t.isTransfer);
  if (firstTransfer) {
    const transferCat = await getOrCreateTransferCategory(db, userId, firstTransfer.type);
    categoryMap.set(TRANSFER_CATEGORY_NAME.toLowerCase(), transferCat.id);
  }

  // ── Tạo categories mới nếu cần ──
  const missingCategoryNames = [
    ...new Set(
      regularTransactions
        .map((t) => t.categoryName.toLowerCase())
        .filter((name) => !categoryMap.has(name))
    ),
  ];

  if (missingCategoryNames.length > 0) {
    // Xác định type cho category mới dựa theo loại giao dịch đầu tiên dùng nó
    for (const name of missingCategoryNames) {
      const firstUse = regularTransactions.find(
        (t) => t.categoryName.toLowerCase() === name
      );
      const isDebt = /(^|\s)(nợ|vay|mượn)(\s|$)/.test(name);
      const catType = isDebt ? "DEBT" : firstUse?.type === "INCOME" ? "INCOME" : "EXPENSE";
      // Giữ nguyên cách viết gốc (VD: "GrabFood"), chỉ viết hoa chữ cái đầu
      const original = firstUse?.categoryName.trim() || name;
      const displayName = original.charAt(0).toUpperCase() + original.slice(1);

      try {
        const newCat = await db.orm.public.Category.create({
          name: displayName,
          type: catType,
          color: isDebt ? "#f59e0b" : "#94a3b8",
          icon: isDebt ? "🤝" : "📦",
          isDefault: false,
          userId,
        });
        categoryMap.set(name, newCat.id);
      } catch {
        // Category đã tồn tại (race condition) — tìm lại đúng theo tên thay vì lấy ngẫu nhiên
        const existing = await db.orm.public.Category
          .where({ userId, name: displayName })
          .first();
        if (existing) {
          categoryMap.set(name, existing.id);
        } else {
          // Fallback tìm kiếm case-insensitive
          const allCats = await db.orm.public.Category.where({ userId }).all();
          const match = allCats.find((c: any) => c.name.toLowerCase() === name);
          if (match) {
            categoryMap.set(name, match.id);
          }
        }
      }
    }
  }

  // ── Kiểm tra tài khoản đối ứng của các dòng chuyển khoản (chống IDOR) ──
  const counterpartIds = [
    ...new Set(
      transactions
        .filter((t) => t.isTransfer && t.counterpartWalletId)
        .map((t) => t.counterpartWalletId as string)
    ),
  ];
  const counterpartNames = new Map<string, string>();
  if (counterpartIds.length > 0) {
    const owned = (await db.orm.public.Wallet.where((w) => w.userId.eq(userId)).all()) as any[];
    for (const id of counterpartIds) {
      const w = owned.find((x) => x.id === id);
      if (!w) {
        return { success: false, imported: 0, error: "Tài khoản đối ứng không tồn tại hoặc không thuộc quyền sở hữu." };
      }
      if (id === validatedWalletId) {
        return { success: false, imported: 0, error: "Tài khoản đối ứng phải khác tài khoản đang import." };
      }
      counterpartNames.set(id, w.name);
    }
  }

  // ── Bulk insert transactions ──
  const transactionData = transactions.map((t) => {
    const catId = categoryMap.get(t.categoryName.toLowerCase());
    if (!catId) {
      throw new Error(`Không tìm thấy category: ${t.categoryName}`);
    }
    const rawNote = (t.note ?? "").trim();
    const description =
      t.isTransfer && !rawNote.startsWith(TRANSFER_PREFIX) ? `${TRANSFER_PREFIX} ${rawNote}`.trim() : rawNote;
    // Tag chi tiết lưu chuẩn "[Tag: ...]" (sau [TRANSFER] nếu là chuyển khoản); bỏ ngoặc vuông để không vỡ định dạng
    const tag = (t.tag ?? "").replace(/[[\]]/g, "").trim();
    const note = tag ? formatTransactionNote({ tag, description }) ?? "" : description;
    return {
      amount: String(t.amount),
      type: t.type,
      note,
      recordedAt: toInstant(t.recordedAt),
      categoryId: catId,
      walletId: validatedWalletId,
      userId,
      // Ảnh hóa đơn chỉ gắn vào vế chính (vế đối ứng của chuyển khoản không nhân đôi ảnh)
      evidenceUrl: t.evidenceUrl || null,
    };
  });

  // ── Vế đối ứng của chuyển khoản ──
  // Import sao kê ngân hàng có dòng trả nợ thẻ: nếu chỉ ghi phía ngân hàng thì dư nợ thẻ không giảm
  // (tiền mất mà nợ vẫn còn). Tạo thêm vế ngược chiều trên tài khoản đối ứng — trừ khi vế đó đã có sẵn
  // (VD đã import sao kê thẻ hoặc đã ghi "Thanh toán thẻ" trước đó) để không ghi nhận hai lần.
  const mirrorData: typeof transactionData = [];
  let counterpartMatched = 0;
  const mirrorRows = transactions.filter((t) => t.isTransfer && t.counterpartWalletId);
  if (mirrorRows.length > 0) {
    const times = mirrorRows.map((t) => Date.parse(t.recordedAt));
    const fromInstant = toInstant(new Date(Math.min(...times) - MIRROR_MATCH_WINDOW_MS));
    const toInstantEnd = toInstant(new Date(Math.max(...times) + MIRROR_MATCH_WINDOW_MS));
    const nearby = (await db.orm.public.Transaction
      .where((t) => t.userId.eq(userId))
      .where((t) => t.recordedAt.gte(fromInstant))
      .where((t) => t.recordedAt.lte(toInstantEnd))
      .all()) as any[];
    const used = new Set<string>();

    for (const t of mirrorRows) {
      const cpId = t.counterpartWalletId as string;
      const mirrorType = t.type === "INCOME" ? "EXPENSE" : "INCOME";
      const cents = toCents(t.amount);
      const time = Date.parse(t.recordedAt);
      const existing = nearby.find(
        (ex) =>
          !used.has(ex.id) &&
          ex.walletId === cpId &&
          ex.type === mirrorType &&
          toCents(ex.amount) === cents &&
          Math.abs(toDate(ex.recordedAt).getTime() - time) <= MIRROR_MATCH_WINDOW_MS
      );
      if (existing) {
        used.add(existing.id);
        counterpartMatched++;
        continue;
      }
      const baseNote = (t.note ?? "").trim().replace(/^\[TRANSFER\]\s*/, "");
      const mirrorTag = (t.tag ?? "").replace(/[[\]]/g, "").trim();
      const direction = mirrorType === "INCOME" ? `Nhận từ ${sourceWalletName}` : `Chuyển sang ${sourceWalletName}`;
      mirrorData.push({
        amount: String(t.amount),
        type: mirrorType,
        note:
          formatTransactionNote({
            tag: mirrorTag,
            description: `${TRANSFER_PREFIX} ${direction}${baseNote ? ` - ${baseNote}` : ""}`,
          }) ?? TRANSFER_PREFIX,
        recordedAt: toInstant(t.recordedAt),
        categoryId: categoryMap.get(TRANSFER_CATEGORY_NAME.toLowerCase())!,
        walletId: cpId,
        userId,
        evidenceUrl: null,
      });
    }
  }

  try {
    await db.transaction(async (tx: any) => {
      for (const txData of [...transactionData, ...mirrorData]) {
        await tx.orm.public.Transaction.create(txData);
      }
    });

    // Số dư ví / thẻ tín dụng ảnh hưởng mọi trang tài chính
    revalidatePath("/", "layout");

    // ── Học quy tắc phân loại từ các dòng người dùng đã sửa danh mục ──
    // (không làm hỏng kết quả import nếu bước học gặp lỗi)
    let learnedRules = 0;
    try {
      // Không học quy tắc từ các dòng chuyển khoản nội bộ
      const corrections = collectCorrections(regularTransactions);
      learnedRules = await upsertCategoryRules(
        userId,
        corrections
          .map((c) => ({ ...c, categoryId: categoryMap.get(c.categoryName.toLowerCase()) ?? "" }))
          .filter((c) => c.categoryId)
      );

      // Quy tắc được áp dụng và người dùng giữ nguyên → tăng độ tin cậy
      const kept = regularTransactions
        .filter((t) => t.ruleKeyword && t.categoryName === t.suggestedCategoryName)
        .map((t) => ({ keyword: t.ruleKeyword!, txType: t.type }));
      const uniqueKept = [...new Map(kept.map((k) => [`${k.keyword}|${k.txType}`, k])).values()]
        // Bỏ các từ khóa vừa được ghi đè ở trên
        .filter((k) => !corrections.some((c) => c.keyword === k.keyword && c.txType === k.txType));
      await reinforceCategoryRules(userId, uniqueKept);
    } catch (learnErr) {
      console.error("[Import] Không thể lưu quy tắc phân loại:", (learnErr as Error)?.message);
    }

    return {
      success: true,
      imported: transactionData.length,
      learnedRules,
      counterpartCreated: mirrorData.length,
      counterpartMatched,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Lỗi không xác định";
    return { success: false, imported: 0, error: message };
  }
}
