"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { GoalSchema, GoalContributionSchema } from "@/schemas/goal";
import { toInstant } from "@/lib/utils";
import { addMoney } from "@/lib/money";
import { updateWithRetry, lockOwnedRow, ActionError, actionErrorMessage } from "@/lib/optimistic-update";

async function getUserId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export async function createGoal(formData: FormData) {
  const userId = await getUserId();
  const parsed = GoalSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  await db.orm.public.Goal.create({
    name: parsed.data.name,
    targetAmount: String(parsed.data.targetAmount),
    deadline: parsed.data.deadline ? toInstant(parsed.data.deadline) : null,
    note: parsed.data.note ?? null,
    userId,
  });
  revalidatePath("/goals");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function updateGoal(id: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = GoalSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const existing = await db.orm.public.Goal.where({ id, userId }).first();
  if (!existing) return { error: "Không tìm thấy mục tiêu" };

  await db.orm.public.Goal.where({ id, userId }).update({
    name: parsed.data.name,
    targetAmount: String(parsed.data.targetAmount),
    deadline: parsed.data.deadline ? toInstant(parsed.data.deadline) : null,
    note: parsed.data.note ?? null,
  });

  revalidatePath("/goals");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function contributeToGoal(goalId: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = GoalContributionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const goal = await db.orm.public.Goal.where({ id: goalId, userId }).first();
  if (!goal) return { error: "Không tìm thấy mục tiêu" };

  // Luôn dùng danh mục SAVINGS (tạo nếu chưa có) — KHÔNG lấy một danh mục chi tiêu bất kỳ,
  // vì như vậy tiền nạp mục tiêu bị tính thành chi tiêu và làm lệch ngân sách của danh mục đó.
  const savingsCategory =
    (await db.orm.public.Category.where({ userId, type: "SAVINGS" }).first()) ??
    (await db.orm.public.Category.upsert({
      create: {
        name: "Tiết kiệm & Mục tiêu",
        type: "SAVINGS",
        icon: "🎯",
        color: "#10b981",
        isDefault: true,
        userId,
      },
      update: {},
      conflictOn: { userId, name: "Tiết kiệm & Mục tiêu" },
    }));

  // Xác định ví trích tiền (nếu truyền "NONE" thì chỉ ghi tăng mục tiêu, nếu truyền ID ví thì trừ ví đó)
  const requestedWalletId = formData.get("walletId")?.toString() || null;
  let resolvedWalletId: string | null = null;

  if (requestedWalletId === "NONE") {
    resolvedWalletId = null;
  } else if (requestedWalletId) {
    const w = await db.orm.public.Wallet.where({ id: requestedWalletId, userId }).first();
    if (w) resolvedWalletId = w.id;
  } else {
    const defaultWallet = await db.orm.public.Wallet.where({ userId, isDefault: true }).first();
    if (defaultWallet) {
      resolvedWalletId = defaultWallet.id;
    } else {
      const firstWallet = await db.orm.public.Wallet.where({ userId }).first();
      if (firstWallet) resolvedWalletId = firstWallet.id;
    }
  }

  try {
    await db.transaction(async (tx: any) => {
      // Khóa mục tiêu trước khi tạo giao dịch trỏ tới nó (cùng thứ tự khóa với deleteGoal)
      if (!(await lockOwnedRow(tx.orm.public.Goal, goalId, userId))) throw new ActionError("Không tìm thấy mục tiêu");
      await tx.orm.public.Transaction.create({
        amount: String(parsed.data.amount),
        type: "EXPENSE",
        categoryId: savingsCategory.id,
        note: parsed.data.note ?? `Nạp vào "${goal.name}"`,
        recordedAt: toInstant(parsed.data.recordedAt),
        goalId,
        walletId: resolvedWalletId,
        userId,
      });

      // Cộng an toàn khi có request đồng thời (bấm "Nạp" 2 lần)
      const res = await updateWithRetry(tx.orm.public.Goal, { id: goalId, userId }, "savedAmount", (g: any) => ({
        savedAmount: String(addMoney(g.savedAmount ?? 0, parsed.data.amount)),
      }));
      if (!res) throw new ActionError("Không tìm thấy mục tiêu");
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidatePath("/goals");
  revalidatePath("/dashboard");
  revalidatePath("/wallets");
  revalidatePath("/transactions");
  revalidatePath("/income");
  return { success: true };
}

export async function deleteGoal(id: string) {
  const userId = await getUserId();
  const goal = await db.orm.public.Goal.where({ id, userId }).first();
  if (!goal) return { error: "Không tìm thấy mục tiêu" };

  await db.transaction(async (tx: any) => {
    // Khóa mục tiêu trước để không có lần nạp mới chen vào giữa lúc gỡ liên kết và xóa
    await lockOwnedRow(tx.orm.public.Goal, id, userId);
    // Gỡ liên kết goalId khỏi TẤT CẢ các giao dịch liên quan để tránh vi phạm Foreign Key constraint
    await tx.orm.public.Transaction
      .where({ goalId: id, userId })
      .updateAndCount({ goalId: null });

    await tx.orm.public.Goal.where({ id, userId }).delete();
  });

  revalidatePath("/goals");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  return { success: true };
}

