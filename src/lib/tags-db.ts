// Nhãn tự đặt (Tag / TransactionTag). Server-only — KHÔNG phải server action: người gọi phải tự xác thực userId.
import { db } from "@/lib/db";

export interface TagInfo {
  id: string;
  name: string;
  color: string;
}

export const MAX_TAGS_PER_TX = 10;

export function normalizeTagNames(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = raw.trim().replace(/^#+/, "").trim().slice(0, 40);
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()].slice(0, MAX_TAGS_PER_TX);
}

export async function listTags(userId: string): Promise<TagInfo[]> {
  const rows = (await db.orm.public.Tag.where({ userId }).orderBy((t) => t.name.asc()).all()) as any[];
  return rows.map((t) => ({ id: t.id, name: t.name, color: t.color }));
}

/** Đặt đúng bộ nhãn này cho giao dịch (tạo nhãn mới nếu chưa có) */
export async function setTransactionTags(t: any, userId: string, transactionId: string, names: string[]): Promise<void> {
  const wanted = normalizeTagNames(names);
  const all = (await t.orm.public.Tag.where({ userId }).all()) as any[];
  const byName = new Map(all.map((x) => [x.name.toLowerCase(), x.id as string]));
  const ids: string[] = [];
  for (const name of wanted) {
    const id =
      byName.get(name.toLowerCase()) ??
      (await t.orm.public.Tag.upsert({ create: { userId, name }, update: {}, conflictOn: { userId, name } })).id;
    ids.push(id);
  }
  const current = (await t.orm.public.TransactionTag.where({ transactionId }).all()) as any[];
  for (const link of current) {
    if (!ids.includes(link.tagId)) await t.orm.public.TransactionTag.where({ id: link.id }).delete();
  }
  const have = new Set(current.map((l) => l.tagId));
  for (const tagId of ids) if (!have.has(tagId)) await t.orm.public.TransactionTag.create({ transactionId, tagId });
}

/** Nhãn của từng giao dịch */
export async function tagsByTransaction(userId: string): Promise<{ tags: TagInfo[]; byTx: Map<string, TagInfo[]> }> {
  const tags = await listTags(userId);
  const byTx = new Map<string, TagInfo[]>();
  if (tags.length === 0) return { tags, byTx };
  const info = new Map(tags.map((t) => [t.id, t]));
  const links = (await db.orm.public.TransactionTag
    .select("transactionId", "tagId")
    .where((l: any) => l.tagId.in([...info.keys()]))
    .all()) as any[];
  for (const l of links) byTx.set(l.transactionId, [...(byTx.get(l.transactionId) ?? []), info.get(l.tagId)!]);
  return { tags, byTx };
}
