"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const TemplateSchema = z.object({
  name: z.string().trim().min(1, "Đặt tên cho mẫu").max(40),
  type: z.enum(["INCOME", "EXPENSE"]),
  amount: z.coerce.number().positive("Số tiền phải lớn hơn 0"),
  note: z.string().trim().max(200).nullish(),
  categoryId: z.string().min(1, "Chọn danh mục"),
  walletId: z.string().nullish(),
});
const MAX_TEMPLATES = 30;

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export async function createTemplate(input: z.input<typeof TemplateSchema>): Promise<{ error?: string }> {
  const userId = await getUserId();
  const parsed = TemplateSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name, type, amount, note, categoryId, walletId } = parsed.data;
  if (!(await db.orm.public.Category.select("id").where({ id: categoryId, userId }).first())) return { error: "Danh mục không tồn tại" };
  if (walletId && !(await db.orm.public.Wallet.select("id").where({ id: walletId, userId }).first())) return { error: "Ví không tồn tại" };
  if ((await db.orm.public.TransactionTemplate.select("id").where({ userId }).all()).length >= MAX_TEMPLATES) {
    return { error: `Tối đa ${MAX_TEMPLATES} mẫu. Hãy xóa bớt mẫu cũ.` };
  }
  await db.orm.public.TransactionTemplate.create({
    userId, name, type, amount: String(amount), note: note || null, categoryId, walletId: walletId || null,
  });
  revalidatePath("/transactions");
  return {};
}

export async function deleteTemplate(id: string): Promise<{ error?: string }> {
  const userId = await getUserId();
  const n = await db.orm.public.TransactionTemplate.where({ id, userId }).deleteAndCount();
  return n ? {} : { error: "Không tìm thấy mẫu" };
}
