"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { z } from "zod";
import { BUDGET_GROUPS, ROLLOVER_MODES } from "@/lib/budget-insights";
import { normalizeTagNames } from "@/lib/tags-db";
import { toInstant } from "@/lib/utils";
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

  // 1 câu INSERT ... ON CONFLICT DO UPDATE → bấm "Lưu" 2 lần không lỗi trùng khóa
  await db.orm.public.Budget.upsert({
    create: { userId, categoryId, limitAmount: String(limitAmount), month, year },
    update: { limitAmount: String(limitAmount) },
    conflictOn: { userId, categoryId, month, year },
  });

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
 * Bỏ ngân sách của danh mục từ kỳ này trở đi, giữ nguyên hạn mức của các tháng trước.
 * Ngân sách tự kế thừa từ tháng trước, nên nếu tháng trước còn hạn mức thì ghi mốc dừng (hạn mức 0,
 * xem getAutoRolloverBudgets) thay vì xóa lịch sử. Hạn mức đặt riêng cho các tháng sau vẫn giữ.
 */
async function stopBudgetFrom(orm: any, userId: string, id: string): Promise<boolean> {
  const target = await resolveBudgetTarget(orm, userId, id);
  if (!target) return false;
  const { categoryId, ym } = target;
  const all = (await orm.public.Budget.where({ userId, categoryId }).all()) as any[];
  if (all.length === 0) return false;

  const ymOf = (b: any) => b.year * 12 + b.month;
  const previous = all.filter((b) => ymOf(b) < ym).sort((x, y) => ymOf(y) - ymOf(x))[0];
  if (previous && Number(previous.limitAmount) > 0) {
    const month = ((ym - 1) % 12) + 1;
    const year = Math.floor((ym - 1) / 12);
    await orm.public.Budget.upsert({
      create: { userId, categoryId, limitAmount: "0", month, year },
      update: { limitAmount: "0" },
      conflictOn: { userId, categoryId, month, year },
    });
    return true;
  }
  const current = all.find((b) => ymOf(b) === ym);
  if (!current) return false;
  await orm.public.Budget.where({ id: current.id, userId }).delete();
  return true;
}

export async function deleteBudget(id: string) {
  const userId = await getUserId();
  await db.transaction(async (t: any) => {
    await stopBudgetFrom(t.orm, userId, id);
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
      if (await stopBudgetFrom(t.orm, userId, id)) count++;
    }
  });

  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return { success: true, count };
}

const CategoryBudgetSchema = z.object({
  budgetGroup: z.enum(BUDGET_GROUPS),
  rolloverMode: z.enum(ROLLOVER_MODES),
  rolloverCap: z.preprocess((v) => (v === "" || v === null || v === undefined ? null : v), z.coerce.number().min(0).max(1e12).nullable()),
});

/** Nhóm 50/30/20 và cách cộng dồn của một danh mục (áp dụng cho mọi tháng) */
export async function updateCategoryBudgetConfig(categoryId: string, formData: FormData): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = CategoryBudgetSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: "Kiểm tra lại cách cộng dồn và mức trần" };
  const { budgetGroup, rolloverMode, rolloverCap } = parsed.data;
  const n = await db.orm.public.Category
    .where({ id: categoryId, userId })
    .updateAndCount({ budgetGroup, rolloverMode, rolloverCap: rolloverCap === null ? null : String(rolloverCap) });
  if (!n) return { error: "Không tìm thấy danh mục" };
  revalidatePath("/budget");
  revalidatePath("/dashboard");
  return {};
}

const day = z.preprocess((v) => (v === "" || v == null ? null : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable());
const ProjectSchema = z
  .object({
    name: z.string().trim().min(1, "Đặt tên cho ngân sách").max(80),
    limitAmount: z.coerce.number().positive("Hạn mức phải lớn hơn 0").max(1e12),
    tag: z.string().trim().min(1, "Nhập nhãn để gom chi tiêu"),
    startDate: day,
    endDate: day,
  })
  .refine((d) => !d.startDate || !d.endDate || d.startDate <= d.endDate, "Ngày kết thúc phải sau ngày bắt đầu");

/** Ngân sách trọn gói cho mọi giao dịch mang một nhãn */
export async function createProjectBudget(formData: FormData): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = ProjectSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, limitAmount, startDate, endDate } = parsed.data;
  const [tagName] = normalizeTagNames([parsed.data.tag]);
  if (!tagName) return { error: "Nhãn không hợp lệ" };
  await db.transaction(async (t: any) => {
    const tags = (await t.orm.public.Tag.where({ userId }).all()) as any[];
    const tag =
      tags.find((x) => x.name.toLowerCase() === tagName.toLowerCase()) ??
      (await t.orm.public.Tag.upsert({ create: { userId, name: tagName }, update: {}, conflictOn: { userId, name: tagName } }));
    await t.orm.public.ProjectBudget.create({
      userId,
      name,
      limitAmount: String(limitAmount),
      tagId: tag.id,
      startDate: startDate ? toInstant(new Date(`${startDate}T00:00:00+07:00`)) : null,
      endDate: endDate ? toInstant(new Date(`${endDate}T23:59:59.999+07:00`)) : null,
    });
  });
  revalidatePath("/budget");
  return {};
}

export async function deleteProjectBudget(id: string): Promise<{ error?: string }> {
  const userId = await getUserId();
  const n = await db.orm.public.ProjectBudget.where({ id, userId }).deleteAndCount();
  revalidatePath("/budget");
  return n ? {} : { error: "Không tìm thấy ngân sách" };
}
