"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getAnomalyNotices } from "@/lib/anomalies-db";
import { getNoticesForUser } from "@/lib/notices-db";
import type { Notice } from "@/lib/notifications";
import { listTags } from "@/lib/tags-db";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export interface QuickAddData {
  categories: { id: string; name: string; type: "INCOME" | "EXPENSE"; icon: string | null }[];
  wallets: { id: string; name: string; isDefault: boolean }[];
  labels: string[];
  templates: { id: string; name: string; type: "INCOME" | "EXPENSE"; amount: number; note: string | null; categoryId: string; walletId: string | null }[];
}

/** Danh mục thu / chi thường và ví cho hộp nhập nhanh (khoản nợ, đầu tư dùng form đầy đủ) */
export async function getQuickAddData(): Promise<QuickAddData> {
  const userId = await getUserId();
  const [categories, wallets, tags, templates] = await Promise.all([
    db.orm.public.Category.select("id", "name", "type", "icon").where({ userId, isHidden: false }).orderBy((c) => c.name.asc()).all(),
    db.orm.public.Wallet.select("id", "name", "isDefault").where({ userId }).orderBy((w) => w.createdAt.asc()).all(),
    listTags(userId),
    db.orm.public.TransactionTemplate.where({ userId }).orderBy((t) => t.createdAt.asc()).all(),
  ]);
  return {
    categories: (categories as any[])
      .filter((c) => c.type === "INCOME" || c.type === "EXPENSE")
      .map((c) => ({ id: c.id, name: c.name, type: c.type, icon: c.icon ?? null })),
    wallets: (wallets as any[]).map((w) => ({ id: w.id, name: w.name, isDefault: Boolean(w.isDefault) })),
    labels: tags.map((t) => t.name),
    templates: (templates as any[]).map((t) => ({
      id: t.id, name: t.name, type: t.type, amount: Number(t.amount), note: t.note ?? null, categoryId: t.categoryId,
      walletId: (wallets as any[]).some((w) => w.id === t.walletId) ? t.walletId : null,
    })),
  };
}

export async function getNotifications(): Promise<Notice[]> {
  const userId = await getUserId();
  const [notices, anomalies] = await Promise.all([
    getNoticesForUser(userId),
    getAnomalyNotices(userId).catch(() => []),
  ]);
  return [...notices, ...anomalies];
}
