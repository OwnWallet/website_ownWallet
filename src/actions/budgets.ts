"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { BudgetSchema } from "@/schemas/budget";

async function getUserId() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export async function upsertBudget(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = BudgetSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const { categoryId, limitAmount, month, year } = parsed.data;

  // Kiểm tra quyền sở hữu danh mục để chống IDOR
  const category = await db.orm.public.Category.where({ id: categoryId, userId }).first();
  if (!category) {
    return { error: { categoryId: ["Danh mục không tồn tại hoặc không thuộc quyền sở hữu"] } };
  }

  const existing = await db.orm.public.Budget
    .where({ userId, categoryId, month, year })
    .first();

  if (existing) {
    await db.orm.public.Budget
      .where({ id: existing.id, userId })
      .update({ limitAmount: String(limitAmount) });
  } else {
    await db.orm.public.Budget.create({
      userId,
      categoryId,
      limitAmount: String(limitAmount),
      month,
      year,
    });
  }

  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return { success: true };
}

/**
 * Resolve a budget id (real, or an inherited "virtual_<categoryId>_<year>_<month>" one)
 * to its category and period. Returns null if it can't be resolved.
 */
async function resolveBudgetTarget(orm: any, userId: string, id: string) {
  if (id.startsWith("virtual_")) {
    const [, categoryId, y, m] = id.split("_");
    const year = Number(y);
    const month = Number(m);
    if (!categoryId || !Number.isInteger(year) || !Number.isInteger(month)) return null;
    return { categoryId, ym: year * 12 + month };
  }
  const target = await orm.public.Budget.where({ id, userId }).first();
  if (!target) return null;
  return { categoryId: target.categoryId as string, ym: target.year * 12 + target.month };
}

/**
 * Delete the category's budget for this period and every earlier period, so it
 * is no longer inherited from this month on. Later explicit budgets are kept.
 * (Previously a virtual id wiped the category's budgets for ALL periods.)
 */
async function deleteBudgetUpTo(orm: any, userId: string, id: string): Promise<boolean> {
  const target = await resolveBudgetTarget(orm, userId, id);
  if (!target) return false;
  const allForCat = await orm.public.Budget
    .where({ userId, categoryId: target.categoryId })
    .all();
  for (const item of allForCat) {
    if (item.year * 12 + item.month <= target.ym) {
      await orm.public.Budget.where({ id: item.id, userId }).delete();
    }
  }
  return true;
}

export async function deleteBudget(id: string) {
  const userId = await getUserId();
  await db.transaction(async (t: any) => {
    await deleteBudgetUpTo(t.orm, userId, id);
  });
  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function deleteBudgets(ids: string[]) {
  if (!ids || ids.length === 0) return { success: true, count: 0 };
  const userId = await getUserId();

  let count = 0;
  await db.transaction(async (t: any) => {
    for (const id of ids) {
      if (await deleteBudgetUpTo(t.orm, userId, id)) count++;
    }
  });

  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return { success: true, count };
}
