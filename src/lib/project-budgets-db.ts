// Server-only — người gọi phải tự xác thực userId.
import { db } from "@/lib/db";
import { instantMs, isTransfer, percentOf } from "@/lib/finance";
import { subMoney, sumMoney } from "@/lib/money";
import { formatDate } from "@/lib/utils";

export interface ProjectBudgetView {
  id: string;
  name: string;
  tag: string;
  limit: number;
  spent: number;
  percent: number;
  period: string;
}

/** Chi thực của dự án = chi trừ hoàn tiền của các giao dịch mang nhãn, trong khoảng ngày (nếu đặt) */
export async function getProjectBudgets(userId: string): Promise<ProjectBudgetView[]> {
  const projects = (await db.orm.public.ProjectBudget.where({ userId }).orderBy((p) => p.createdAt.desc()).all()) as any[];
  if (projects.length === 0) return [];
  const tagIds = [...new Set(projects.map((p) => p.tagId as string))];
  const [tags, links] = (await Promise.all([
    db.orm.public.Tag.where({ userId }).all(),
    db.orm.public.TransactionTag.select("transactionId", "tagId").where((l: any) => l.tagId.in(tagIds)).all(),
  ])) as any[][];
  const txIds = [...new Set(links.map((l) => l.transactionId as string))];
  const txs = txIds.length
    ? ((await db.orm.public.Transaction
        .select("id", "amount", "type", "recordedAt", "note")
        .where({ userId })
        .where((t: any) => t.id.in(txIds))
        .all()) as any[])
    : [];
  const byId = new Map(txs.map((t) => [t.id, t]));
  const tagName = new Map(tags.map((t) => [t.id, t.name as string]));

  return projects.map((p) => {
    const from = instantMs(p.startDate) ?? -Infinity;
    const to = instantMs(p.endDate) ?? Infinity;
    const mine = links
      .filter((l) => l.tagId === p.tagId)
      .map((l) => byId.get(l.transactionId))
      .filter((t) => t && !isTransfer(t) && instantMs(t.recordedAt)! >= from && instantMs(t.recordedAt)! <= to);
    const total = (type: string) => sumMoney(mine.filter((t) => t.type === type).map((t) => Number(t.amount)));
    const spent = Math.max(0, subMoney(total("EXPENSE"), total("INCOME")));
    const limit = Number(p.limitAmount);
    return {
      id: p.id,
      name: p.name,
      tag: tagName.get(p.tagId) ?? "",
      limit,
      spent,
      percent: percentOf(spent, limit),
      period: [p.startDate ? `từ ${formatDate(p.startDate)}` : "", p.endDate ? `đến ${formatDate(p.endDate)}` : ""].filter(Boolean).join(" ") || "Không giới hạn thời gian",
    };
  });
}
