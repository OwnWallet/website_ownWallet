"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import { listTags, normalizeTagNames, type TagInfo } from "@/lib/tags-db";

type Result = { error: string } | { count: number };
const IdsSchema = z.array(z.string().min(1).max(100)).min(1).max(2000);

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

function refresh() {
  for (const path of ["/transactions", "/settings", "/budget"]) revalidatePath(path);
}

export async function getMyTags(): Promise<TagInfo[]> {
  return listTags(await getUserId());
}

/** Đổi tên / màu. Trùng tên với nhãn khác thì gộp hai nhãn làm một. */
export async function updateTag(id: string, input: { name: string; color: string }): Promise<Result> {
  const userId = await getUserId();
  const [name] = normalizeTagNames([String(input?.name ?? "")]);
  if (!name) return { error: "Nhập tên nhãn" };
  if (!/^#[0-9a-fA-F]{6}$/.test(String(input?.color))) return { error: "Màu không hợp lệ" };
  let count = 0;
  try {
    await db.transaction(async (t: any) => {
      const tag = await lockOwnedRow<any>(t.orm.public.Tag, id, userId);
      if (!tag) throw new ActionError("Không tìm thấy nhãn");
      const same = ((await t.orm.public.Tag.where({ userId }).all()) as any[]).find(
        (x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase()
      );
      if (!same) {
        await t.orm.public.Tag.where({ id, userId }).update({ name, color: input.color });
        return;
      }
      const taken = new Set(((await t.orm.public.TransactionTag.where({ tagId: same.id }).all()) as any[]).map((l) => l.transactionId));
      for (const link of (await t.orm.public.TransactionTag.where({ tagId: id }).all()) as any[]) {
        if (taken.has(link.transactionId)) continue;
        await t.orm.public.TransactionTag.where({ id: link.id }).update({ tagId: same.id });
        count++;
      }
      await t.orm.public.ProjectBudget.where({ userId, tagId: id }).updateAndCount({ tagId: same.id });
      await t.orm.public.Tag.where({ id, userId }).delete();
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể lưu nhãn") };
  }
  refresh();
  return { count };
}

/** Xóa nhãn khỏi mọi giao dịch; giao dịch giữ nguyên */
export async function deleteTag(id: string): Promise<Result> {
  const userId = await getUserId();
  if (await db.orm.public.ProjectBudget.select("id").where({ userId, tagId: id }).first()) {
    return { error: "Nhãn đang dùng cho một ngân sách dự án. Hãy xóa ngân sách đó trước." };
  }
  const count = await db.orm.public.Tag.where({ id, userId }).deleteAndCount();
  refresh();
  return count ? { count } : { error: "Không tìm thấy nhãn" };
}

/** Gắn / gỡ một nhãn cho nhiều giao dịch. Trả về đúng các giao dịch vừa đổi để hoàn tác. */
export async function bulkTag(ids: string[], name: string, mode: "add" | "remove"): Promise<{ error: string } | { ids: string[] }> {
  const userId = await getUserId();
  const parsed = IdsSchema.safeParse(ids);
  const [clean] = normalizeTagNames([String(name ?? "")]);
  if (!parsed.success || !clean) return { error: "Dữ liệu không hợp lệ" };
  const changed: string[] = [];
  try {
    await db.transaction(async (t: any) => {
      const owned = (await t.orm.public.Transaction.select("id").where({ userId }).where((x: any) => x.id.in(parsed.data)).all()) as any[];
      let tag = ((await t.orm.public.Tag.where({ userId }).all()) as any[]).find((x) => x.name.toLowerCase() === clean.toLowerCase());
      if (!tag) {
        if (mode === "remove") return;
        tag = await t.orm.public.Tag.upsert({ create: { userId, name: clean }, update: {}, conflictOn: { userId, name: clean } });
      }
      const links = new Set(((await t.orm.public.TransactionTag.where({ tagId: tag.id }).all()) as any[]).map((l) => l.transactionId));
      for (const { id } of owned) {
        if (links.has(id) === (mode === "add")) continue;
        if (mode === "add") await t.orm.public.TransactionTag.create({ transactionId: id, tagId: tag.id });
        else await t.orm.public.TransactionTag.where({ transactionId: id, tagId: tag.id }).deleteAndCount();
        changed.push(id);
      }
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể gắn nhãn") };
  }
  refresh();
  return { ids: changed };
}
