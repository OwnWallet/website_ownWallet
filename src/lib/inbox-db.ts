import { db } from "@/lib/db";
import { findMatchingRule, normalizeText } from "@/lib/category-rules";
import { getCategoryRules } from "@/lib/category-rules-db";
import { getCategoryTags } from "@/lib/constants";
import { ActionError, lockOwnedRow } from "@/lib/optimistic-update";
import { toInstant } from "@/lib/utils";

export interface EnqueueInboxInput {
  source: "WEBHOOK" | "TELEGRAM";
  rawText: string;
  amount: number;
  type: "INCOME" | "EXPENSE";
  note: string;
  recordedAt: Date;
  dedupeKey: string;
  categoryId?: string | null;
  walletId?: string | null;
  accountHint?: string;
  bankHint?: string;
  autoApprove?: boolean;
}

export interface EnqueueInboxResult {
  id: string;
  duplicate: boolean;
  autoApproved: boolean;
  transactionId?: string;
  categoryName?: string | null;
  walletName?: string | null;
}

/** Đoán danh mục & ví phù hợp nhất từ quy tắc đã học, tên danh mục/tag, số tài khoản hoặc ví mặc định */
async function resolveDefaults(
  userId: string,
  input: Pick<EnqueueInboxInput, "type" | "note" | "categoryId" | "walletId" | "accountHint" | "bankHint">
): Promise<{
  categoryId: string | null;
  categoryName: string | null;
  walletId: string | null;
  walletName: string | null;
}> {
  const [categories, wallets, rules] = await Promise.all([
    db.orm.public.Category.where({ userId, isHidden: false }).all(),
    db.orm.public.Wallet.where({ userId }).orderBy((w) => w.createdAt.asc()).all(),
    getCategoryRules(userId).catch(() => []),
  ]);

  // 1. Danh mục
  let pickedCat = input.categoryId ? categories.find((c) => c.id === input.categoryId) ?? null : null;
  if (!pickedCat) {
    const matchedRule = findMatchingRule(input.note, input.type, rules);
    if (matchedRule) {
      pickedCat = categories.find((c) => c.id === matchedRule.categoryId) ?? null;
    }
  }
  if (!pickedCat) {
    const normNote = normalizeText(input.note);
    const sameType = categories.filter((c) => c.type === input.type);
    // Khớp theo tag chi tiết hoặc tên danh mục
    for (const c of sameType) {
      const catNorm = normalizeText(c.name);
      if (catNorm && normNote.includes(catNorm)) {
        pickedCat = c;
        break;
      }
      const tags = getCategoryTags(c.name);
      if (tags.some((t) => {
        const tn = normalizeText(t);
        return tn.length >= 3 && normNote.includes(tn);
      })) {
        pickedCat = c;
        break;
      }
    }
    // Dự phòng danh mục "Khác" hoặc danh mục đầu tiên cùng chiều
    if (!pickedCat) {
      pickedCat =
        sameType.find((c) => normalizeText(c.name).includes("KHAC")) ??
        sameType[0] ??
        categories[0] ??
        null;
    }
  }

  // 2. Ví
  let pickedWallet = input.walletId ? wallets.find((w) => w.id === input.walletId) ?? null : null;
  if (!pickedWallet && input.accountHint) {
    pickedWallet = wallets.find((w) => (w.accountNumber ?? "").endsWith(input.accountHint!)) ?? null;
  }
  if (!pickedWallet && input.bankHint) {
    const bh = normalizeText(input.bankHint);
    pickedWallet =
      wallets.find((w) => normalizeText(w.bankName ?? "").includes(bh) || normalizeText(w.name).includes(bh)) ?? null;
  }
  if (!pickedWallet) {
    pickedWallet =
      wallets.find((w) => w.isDefault) ??
      wallets.find((w) => w.type !== "CREDIT") ??
      wallets[0] ??
      null;
  }

  return {
    categoryId: pickedCat?.id ?? null,
    categoryName: pickedCat?.name ?? null,
    walletId: pickedWallet?.id ?? null,
    walletName: pickedWallet?.name ?? null,
  };
}

/** Ghi giao dịch vào InboxItem (chống trùng theo dedupeKey), tùy chọn tự duyệt thành Transaction ngay */
export async function enqueueInboxItem(userId: string, input: EnqueueInboxInput): Promise<EnqueueInboxResult> {
  const existing = (await db.orm.public.InboxItem
    .select("id", "status")
    .where({ userId, dedupeKey: input.dedupeKey })
    .first()) as { id: string; status: string } | null;

  if (existing) {
    return { id: existing.id, duplicate: true, autoApproved: existing.status === "DONE" };
  }

  const defaults = await resolveDefaults(userId, input);
  const canAutoPost = Boolean(input.autoApprove && defaults.categoryId);

  let createdId = "";
  let transactionId: string | undefined;

  await db.transaction(async (tx: any) => {
    const item = (await tx.orm.public.InboxItem.create({
      userId,
      source: input.source,
      rawText: input.rawText.slice(0, 1000),
      amount: String(input.amount),
      type: input.type,
      note: input.note.slice(0, 300),
      categoryId: defaults.categoryId,
      walletId: defaults.walletId,
      status: canAutoPost ? "DONE" : "PENDING",
      dedupeKey: input.dedupeKey,
      recordedAt: toInstant(input.recordedAt),
    })) as { id: string };
    createdId = item.id;

    if (canAutoPost && defaults.categoryId) {
      const createdTx = (await tx.orm.public.Transaction.create({
        amount: String(input.amount),
        type: input.type,
        categoryId: defaults.categoryId,
        walletId: defaults.walletId,
        note: input.note.slice(0, 300),
        recordedAt: toInstant(input.recordedAt),
        userId,
      })) as { id: string };
      transactionId = createdTx.id;
    }
  });

  return {
    id: createdId,
    duplicate: false,
    autoApproved: canAutoPost,
    transactionId,
    categoryName: defaults.categoryName,
    walletName: defaults.walletName,
  };
}

export interface ApproveInboxPatch {
  amount?: number;
  type?: "INCOME" | "EXPENSE";
  note?: string;
  categoryId?: string;
  walletId?: string | null;
}

/** Duyệt nguyên tử 1 mục InboxItem từ PENDING → DONE và tạo Transaction thật */
export async function approveInboxItem(
  userId: string,
  itemId: string,
  patch: ApproveInboxPatch = {}
): Promise<{ transactionId: string }> {
  let txId = "";

  await db.transaction(async (tx: any) => {
    const item = await lockOwnedRow<any>(tx.orm.public.InboxItem, itemId, userId);
    if (!item) throw new ActionError("Không tìm thấy mục trong hộp thư.");
    if (item.status !== "PENDING") throw new ActionError("Mục này đã được xử lý trước đó.");

    const finalAmount = patch.amount !== undefined ? patch.amount : Number(item.amount);
    if (!Number.isFinite(finalAmount) || finalAmount <= 0 || finalAmount > 100_000_000_000) {
      throw new ActionError("Số tiền không hợp lệ.");
    }
    const finalType: "INCOME" | "EXPENSE" = patch.type ?? item.type;
    const finalCategoryId = patch.categoryId ?? item.categoryId;
    if (!finalCategoryId) throw new ActionError("Vui lòng chọn danh mục trước khi duyệt.");

    const cat = await tx.orm.public.Category.select("id").where({ id: finalCategoryId, userId }).first();
    if (!cat) throw new ActionError("Danh mục không hợp lệ.");

    const rawWalletId = patch.walletId !== undefined ? patch.walletId : item.walletId;
    let finalWalletId: string | null = null;
    if (rawWalletId) {
      const w = await tx.orm.public.Wallet.select("id").where({ id: rawWalletId, userId }).first();
      if (!w) throw new ActionError("Ví không hợp lệ.");
      finalWalletId = w.id;
    }

    const finalNote = (patch.note !== undefined ? patch.note : item.note ?? "").trim().slice(0, 300) || null;

    const updated = await tx.orm.public.InboxItem
      .where({ id: itemId, userId, status: "PENDING" })
      .updateAndCount({
        status: "DONE",
        amount: String(finalAmount),
        type: finalType,
        note: finalNote,
        categoryId: finalCategoryId,
        walletId: finalWalletId,
      });
    if (updated !== 1) throw new ActionError("Mục này vừa được xử lý bởi yêu cầu khác.");

    const createdTx = (await tx.orm.public.Transaction.create({
      amount: String(finalAmount),
      type: finalType,
      categoryId: finalCategoryId,
      walletId: finalWalletId,
      note: finalNote,
      recordedAt: item.recordedAt,
      userId,
    })) as { id: string };
    txId = createdTx.id;
  });

  return { transactionId: txId };
}
