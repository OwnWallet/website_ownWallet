"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toDate, toInstant } from "@/lib/utils";
import { toCents } from "@/lib/money";
import { ConfirmImportSchema } from "@/schemas/ai-import";
import { revalidatePath } from "next/cache";
import { collectCorrections } from "@/lib/category-rules";
import { upsertCategoryRules, reinforceCategoryRules } from "@/lib/category-rules-db";
import { deleteEvidence, storeEvidenceBatch } from "@/lib/evidence-storage";
import { isTransfer, TRANSFER_CATEGORY_NAME, TRANSFER_PREFIX } from "@/lib/finance";
import { getOrCreateTransferCategory } from "@/lib/transfer-category";
import { formatTransactionNote } from "@/lib/constants";
import { ActionError, lockUser, safeErrorMessage } from "@/lib/optimistic-update";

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

/** Số dòng mỗi câu INSERT (tránh vượt giới hạn 65.535 tham số của Postgres) */
const INSERT_CHUNK_SIZE = 500;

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

  const categoryMap = new Map<string, string>();
  let counterpartCreated = 0;
  let counterpartMatched = 0;
  let evidence: (string | null)[] = [];
  let committed = false;

  try {
    // Tải ảnh hóa đơn trước khi mở transaction để không giữ khóa DB trong lúc chờ mạng
    evidence = await storeEvidenceBatch(userId, transactions.map((t) => t.evidenceUrl));

    // Tạo danh mục, tìm vế đối ứng và ghi giao dịch là MỘT đơn vị: lỗi giữa chừng không để lại danh mục rác,
    // và 2 lần import song song phải xếp hàng nên không tạo trùng vế đối ứng.
    await db.transaction(async (tx: any) => {
      await lockUser(tx, userId);

      // ── Lấy toàn bộ categories của user ──
      const existingCategories = await tx.orm.public.Category
        .select("id", "name")
        .where({ userId })
        .all();

      for (const c of existingCategories as { id: string; name: string }[]) categoryMap.set(c.name.toLowerCase(), c.id);

      // ── Danh mục chuyển khoản nội bộ (một danh mục dùng chung cho cả chiều vào / ra) ──
      const firstTransfer = transactions.find((t) => t.isTransfer);
      if (firstTransfer) {
        const transferCat = await getOrCreateTransferCategory(tx, userId, firstTransfer.type);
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

          // upsert: danh mục cùng tên vừa được tạo ở nơi khác thì dùng lại, không làm hỏng cả lần import
          const cat = await tx.orm.public.Category.upsert({
            create: {
              name: displayName,
              type: catType,
              color: isDebt ? "#f59e0b" : "#94a3b8",
              icon: isDebt ? "🤝" : "📦",
              isDefault: false,
              userId,
            },
            update: {},
            conflictOn: { userId, name: displayName },
          });
          categoryMap.set(name, cat.id);
        }
      }

      // ── Bulk insert transactions ──
      const transactionData = transactions.map((t, index) => {
        const catId = categoryMap.get(t.categoryName.toLowerCase());
        if (!catId) {
          throw new ActionError(`Không tìm thấy danh mục: ${t.categoryName}`);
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
          evidenceUrl: evidence[index],
          transferGroupId: null as string | null,
        };
      });

      // ── Vế đối ứng của chuyển khoản ──
      // Import sao kê ngân hàng có dòng trả nợ thẻ: nếu chỉ ghi phía ngân hàng thì dư nợ thẻ không giảm
      // (tiền mất mà nợ vẫn còn). Tạo thêm vế ngược chiều trên tài khoản đối ứng — trừ khi vế đó đã có sẵn
      // (VD đã import sao kê thẻ hoặc đã ghi "Thanh toán thẻ" trước đó) để không ghi nhận hai lần.
      const mirrorData: typeof transactionData = [];
      const mirrorRows = transactions
        .map((t, index) => ({ t, row: transactionData[index] }))
        .filter(({ t }) => t.isTransfer && t.counterpartWalletId);
      if (mirrorRows.length > 0) {
        const times = mirrorRows.map(({ t }) => Date.parse(t.recordedAt));
        const fromInstant = toInstant(new Date(Math.min(...times) - MIRROR_MATCH_WINDOW_MS));
        const toInstantEnd = toInstant(new Date(Math.max(...times) + MIRROR_MATCH_WINDOW_MS));
        const nearby = (await tx.orm.public.Transaction
          .select("id", "walletId", "type", "amount", "recordedAt", "note", "transferGroupId")
          .where((t: any) => t.userId.eq(userId))
          .where((t: any) => t.recordedAt.gte(fromInstant))
          .where((t: any) => t.recordedAt.lte(toInstantEnd))
          .all()) as any[];
        const used = new Set<string>();

        for (const { t, row } of mirrorRows) {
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
            // Ghép cặp với vế có sẵn — trừ khi vế đó đã thuộc cặp khác hoặc không được ghi là chuyển khoản
            if (!existing.transferGroupId && isTransfer(existing)) {
              const groupId = crypto.randomUUID();
              const linked = await tx.orm.public.Transaction
                .where({ id: existing.id, userId, transferGroupId: null })
                .updateAndCount({ transferGroupId: groupId });
              if (linked === 1) row.transferGroupId = groupId;
            }
            continue;
          }
          const baseNote = (t.note ?? "").trim().replace(/^\[TRANSFER\]\s*/, "");
          const mirrorTag = (t.tag ?? "").replace(/[[\]]/g, "").trim();
          const direction = mirrorType === "INCOME" ? `Nhận từ ${sourceWalletName}` : `Chuyển sang ${sourceWalletName}`;
          row.transferGroupId = crypto.randomUUID();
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
            transferGroupId: row.transferGroupId,
          });
        }
      }

      const allRows = [...transactionData, ...mirrorData];
      for (let i = 0; i < allRows.length; i += INSERT_CHUNK_SIZE) {
        await tx.orm.public.Transaction.createAndCount(allRows.slice(i, i + INSERT_CHUNK_SIZE));
      }
      counterpartCreated = mirrorData.length;
    });
    committed = true;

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
      imported: transactions.length,
      learnedRules,
      counterpartCreated,
      counterpartMatched,
    };
  } catch (err: unknown) {
    if (!committed) await deleteEvidence(userId, evidence);
    return { success: false, imported: 0, error: safeErrorMessage(err, "Không thể nhập giao dịch. Chưa có dữ liệu nào được lưu, vui lòng thử lại.") };
  }
}
