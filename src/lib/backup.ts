// Sao lưu / khôi phục toàn bộ dữ liệu của một người dùng. Server-only — người gọi phải tự xác thực userId.
// Không gồm: mật khẩu, API key, token, hộp chờ duyệt, thùng rác, ảnh hóa đơn.
import { z } from "zod";
import { db } from "@/lib/db";
import { getCategoryRules, upsertCategoryRules } from "@/lib/category-rules-db";
import { ActionError, lockUser } from "@/lib/optimistic-update";
import { toDate, toInstant } from "@/lib/utils";

type Kind = "id" | "text" | "text?" | "num" | "num?" | "int" | "int?" | "bool" | "date" | "date?";
/** Tham chiếu tới bảng khác; loose = trỏ tới giao dịch có thể đã bị xóa, không thấy thì để trống */
type Ref = { ref: string; optional?: boolean; loose?: boolean };
type Column = Kind | Ref | readonly string[];

const TX_TYPE = ["INCOME", "EXPENSE"] as const;

/** Thứ tự bảng = thứ tự ghi khi khôi phục (bảng được tham chiếu đứng trước) */
export const BACKUP_TABLES: Record<string, Record<string, Column>> = {
  Category: {
    id: "id", name: "text", type: ["EXPENSE", "INCOME", "INVEST", "DEBT", "SAVINGS"], color: "text", icon: "text?", isDefault: "bool", createdAt: "date",
    isHidden: "bool", budgetGroup: "text?", rolloverMode: "text", rolloverCap: "num?",
  },
  Wallet: {
    id: "id", name: "text", accountNumber: "text?", bankName: "text?", balance: "num", color: "text?", icon: "text?", isDefault: "bool",
    type: ["BANK", "CASH", "CREDIT"], creditLimit: "num?", statementDay: "int?", paymentDueDay: "int?", createdAt: "date",
    currency: "text", openingOriginal: "num?",
  },
  Goal: { id: "id", name: "text", targetAmount: "num", savedAmount: "num", deadline: "date?", note: "text?", createdAt: "date", icon: "text?", emergencyMonths: "int?" },
  Investment: {
    id: "id", name: "text", ticker: "text?", assetType: "text?", exchange: "text?", targetPrice: "num?", note: "text?", quantity: "num",
    buyPrice: "num", currentPrice: "num?", boughtAt: "date", createdAt: "date", priceSource: "text?", priceUpdatedAt: "date?",
  },
  Debt: {
    id: "id", person: "text", amount: "num", paidAmount: "num", direction: ["OWE", "OWED"], status: ["PENDING", "PARTIAL", "PAID"],
    priority: "text", dueDate: "date?", note: "text?", createdAt: "date",
  },
  Budget: { id: "id", limitAmount: "num", month: "int", year: "int", categoryId: { ref: "Category" } },
  Transaction: {
    id: "id", amount: "num", note: "text?", recordedAt: "date", createdAt: "date", type: TX_TYPE, transferGroupId: "text?",
    splitGroupId: "text?", originalAmount: "num?", originalCurrency: "text?", goalWithdraw: "bool",
    categoryId: { ref: "Category" }, goalId: { ref: "Goal", optional: true }, walletId: { ref: "Wallet", optional: true },
  },
  InvestLog: {
    id: "id", action: ["BUY", "SELL"], quantity: "num", price: "num", feeAmount: "num?", taxAmount: "num?", realizedPnl: "num?",
    recordedAt: "date", createdAt: "date", investmentId: { ref: "Investment" }, txId: { ref: "Transaction", optional: true, loose: true },
  },
  DebtLog: {
    id: "id", type: ["INIT", "TOPUP", "PAYMENT", "NOTE"], amount: "num?", note: "text?", recordedAt: "date", createdAt: "date",
    debtId: { ref: "Debt" }, txId: { ref: "Transaction", optional: true, loose: true },
  },
  CashFlowSource: {
    id: "id", name: "text", amount: "num", type: ["SALARY", "INVESTMENT_DIVIDEND", "RENTAL", "INTEREST", "BUSINESS", "OTHER"],
    frequency: ["MONTHLY", "BIWEEKLY", "WEEKLY", "QUARTERLY", "YEARLY", "ONE_TIME"], dayOfMonth: "int?", nextExpectedDate: "date",
    isActive: "bool", autoPost: "bool", note: "text?", createdAt: "date", walletId: { ref: "Wallet", optional: true },
    categoryId: { ref: "Category", optional: true }, investmentId: { ref: "Investment", optional: true },
  },
  CardInstallment: {
    id: "id", name: "text", principal: "num", months: "int", feeAmount: "num", startDate: "date", note: "text?", createdAt: "date",
    walletId: { ref: "Wallet" }, transactionId: { ref: "Transaction", optional: true, loose: true },
    feeTransactionId: { ref: "Transaction", optional: true, loose: true },
  },
  Subscription: {
    id: "id", name: "text", provider: "text?", serviceGroup: ["AI", "CLOUD_DEV", "ENTERTAINMENT", "PRODUCTIVITY", "UTILITY", "OTHER"],
    amount: "num", currency: ["VND", "USD"], exchangeRate: "num?", billingCycle: ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"],
    billingDay: "int?", nextBillingDate: "date", remindDaysBefore: "int", autoRenew: "bool", autoPost: "bool",
    status: ["ACTIVE", "TRIAL", "PAUSED", "CANCELLED"], cancelUrl: "text?", note: "text?", lastPaidAt: "date?", createdAt: "date",
    walletId: { ref: "Wallet", optional: true }, categoryId: { ref: "Category", optional: true },
  },
  SubscriptionPrice: { id: "id", amount: "num", currency: ["VND", "USD"], changedAt: "date", subscriptionId: { ref: "Subscription" } },
  SubscriptionMember: { id: "id", person: "text", shareAmount: "num", subscriptionId: { ref: "Subscription" } },
  InvestIncome: {
    id: "id", kind: ["CASH", "STOCK"], amount: "num", quantity: "num", recordedAt: "date", createdAt: "date",
    investmentId: { ref: "Investment" }, txId: { ref: "Transaction", optional: true, loose: true },
  },
  Tag: { id: "id", name: "text", color: "text", createdAt: "date" },
  TransactionTag: { id: "id", transactionId: { ref: "Transaction" }, tagId: { ref: "Tag" } },
  TransactionTemplate: {
    id: "id", name: "text", type: TX_TYPE, amount: "num", note: "text?", createdAt: "date",
    categoryId: { ref: "Category" }, walletId: { ref: "Wallet", optional: true, loose: true },
  },
  ProjectBudget: { id: "id", name: "text", limitAmount: "num", startDate: "date?", endDate: "date?", createdAt: "date", tagId: { ref: "Tag" } },
  TermDeposit: {
    id: "id", name: "text", principal: "num", annualRate: "num", termMonths: "int", openedAt: "date", maturityAt: "date",
    onMaturity: ["CLOSE", "ROLL_PRINCIPAL", "ROLL_ALL"], status: ["ACTIVE", "CLOSED"], interestPaid: "num?", closedAt: "date?",
    note: "text?", createdAt: "date", walletId: { ref: "Wallet", optional: true, loose: true },
    openTxId: { ref: "Transaction", optional: true, loose: true }, closeTxId: { ref: "Transaction", optional: true, loose: true },
    interestTxId: { ref: "Transaction", optional: true, loose: true },
  },
  AllocationTarget: { id: "id", assetType: "text", percent: "num" },
  NetWorthSnapshot: {
    id: "id", day: "text", cash: "num", goals: "num", deposits: "num", investments: "num", receivables: "num",
    cardDebt: "num", payables: "num", total: "num", createdAt: "date",
  },
  Counterparty: { id: "id", name: "text", bankBin: "text?", accountNumber: "text?", createdAt: "date" },
  ImportPreset: { id: "id", name: "text", signature: "text", mapping: "text", createdAt: "date" },
};

/** Bảng con không có cột userId */
const CHILD_TABLES: Record<string, { parent: string; key: string }> = {
  InvestLog: { parent: "Investment", key: "investmentId" },
  DebtLog: { parent: "Debt", key: "debtId" },
  SubscriptionPrice: { parent: "Subscription", key: "subscriptionId" },
  SubscriptionMember: { parent: "Subscription", key: "subscriptionId" },
  InvestIncome: { parent: "Investment", key: "investmentId" },
  TransactionTag: { parent: "Tag", key: "tagId" },
};
const INSERT_CHUNK = 200;

function columnSchema(col: Column): z.ZodType {
  if (Array.isArray(col)) return z.enum(col as [string, ...string[]]);
  if (typeof col === "object") {
    const ref = z.string().min(1).max(100);
    return (col as Ref).optional ? ref.nullable() : ref;
  }
  const base = String(col).replace("?", "");
  const schema: z.ZodType =
    base === "id" ? z.string().min(1).max(100)
    : base === "text" ? z.string().max(10_000)
    : base === "num" ? z.string().regex(/^-?\d{1,20}(\.\d{1,20})?$/)
    : base === "int" ? z.number().int()
    : base === "bool" ? z.boolean()
    : z.iso.datetime();
  return String(col).endsWith("?") ? schema.nullable() : schema;
}

const BackupSchema = z.object({
  app: z.literal("ownwallet"),
  version: z.literal(1),
  exportedAt: z.string(),
  usdToVndRate: z.string().regex(/^\d{1,9}(\.\d{1,6})?$/),
  tables: z.object(
    Object.fromEntries(
      Object.entries(BACKUP_TABLES).map(([name, cols]) => [
        name,
        z.array(z.object(Object.fromEntries(Object.entries(cols).map(([c, k]) => [c, columnSchema(k)])))).max(100_000),
      ])
    )
  ),
  categoryRules: z
    .array(z.object({ keyword: z.string().min(1).max(200), txType: z.enum(TX_TYPE), categoryId: z.string() }))
    .max(10_000),
});

export async function buildBackup(userId: string) {
  const user = (await db.orm.public.User.select("usdToVndRate").where({ id: userId }).first()) as any;
  const orm = db.orm.public as any;
  const raw: Record<string, any[]> = {};
  for (const table of Object.keys(BACKUP_TABLES)) {
    const child = CHILD_TABLES[table];
    const columns = Object.keys(BACKUP_TABLES[table]);
    if (!child) {
      raw[table] = await orm[table].select(...columns).where({ userId }).all();
      continue;
    }
    const parentIds = raw[child.parent].map((p) => p.id);
    raw[table] = parentIds.length
      ? await orm[table].select(...columns).where((r: any) => r[child.key].in(parentIds)).all()
      : [];
  }

  const tables = Object.fromEntries(
    Object.entries(BACKUP_TABLES).map(([table, cols]) => [
      table,
      raw[table].map((row) =>
        Object.fromEntries(
          Object.entries(cols).map(([c, kind]) => {
            const v = row[c];
            if (v === null || v === undefined) return [c, null];
            const base = String(kind).replace("?", "");
            if (base === "num") return [c, String(v)];
            if (base === "date") return [c, toDate(v).toISOString()];
            return [c, v];
          })
        )
      ),
    ])
  );
  const rules = await getCategoryRules(userId);
  return {
    app: "ownwallet" as const,
    version: 1 as const,
    exportedAt: new Date().toISOString(),
    usdToVndRate: String(user?.usdToVndRate ?? "25500"),
    tables,
    categoryRules: rules.map((r) => ({ keyword: r.keyword, txType: r.txType, categoryId: r.categoryId })),
  };
}

/**
 * Khôi phục vào tài khoản còn trống: tất cả hoặc không gì cả. Mọi id được cấp mới nên không thể đè lên dữ liệu nào đang có.
 */
export async function restoreBackup(userId: string, json: string): Promise<Record<string, number>> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new ActionError("File không phải JSON hợp lệ");
  }
  const parsed = BackupSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ActionError(`File sao lưu không đúng định dạng (${issue.path.join(".") || "gốc"})`);
  }
  const tables = parsed.data.tables as Record<string, Record<string, any>[]>;
  // Mã giao dịch cấp trước: ghi chú khoản nợ đời cũ có nhúng [tx_id:...] mà bảng Debt lại ghi trước Transaction
  const txIds = new Map(tables.Transaction.map((tx) => [tx.id as string, crypto.randomUUID() as string]));
  const ids: Record<string, Map<string, string>> = {};
  const counts: Record<string, number> = {};

  await db.transaction(async (t: any) => {
    const orm = t.orm.public;
    // Khóa trước khi kiểm tra: bấm khôi phục hai lần thì lần sau thấy tài khoản không còn trống
    await lockUser(t, userId);
    await orm.User.where({ id: userId }).updateAndCount({ usdToVndRate: parsed.data.usdToVndRate });
    for (const table of Object.keys(BACKUP_TABLES)) {
      if (table === "Category" || CHILD_TABLES[table]) continue;
      if (await orm[table].select("id").where({ userId }).first()) {
        throw new ActionError("Chỉ khôi phục được vào tài khoản chưa có dữ liệu. Tài khoản này đang có dữ liệu nên không có gì bị thay đổi.");
      }
    }

    const existing = new Map(
      ((await orm.Category.select("id", "name").where({ userId }).all()) as any[]).map((c) => [c.name as string, c.id as string])
    );
    for (const [table, cols] of Object.entries(BACKUP_TABLES)) {
      const map = (ids[table] = new Map<string, string>());
      const rows: Record<string, unknown>[] = [];
      for (const row of tables[table]) {
        if (map.has(row.id)) throw new ActionError(`File sao lưu bị trùng mã trong bảng ${table}`);
        // Danh mục mặc định đã có sẵn trong tài khoản mới → dùng lại theo tên
        const reused = table === "Category" ? existing.get(row.name) : undefined;
        const id = reused ?? (table === "Transaction" ? txIds.get(row.id)! : crypto.randomUUID());
        map.set(row.id, id);
        if (reused) {
          const { isHidden, budgetGroup, rolloverMode, rolloverCap } = row;
          await orm.Category.where({ id: reused, userId }).updateAndCount({ isHidden, budgetGroup, rolloverMode, rolloverCap });
          continue;
        }

        const out: Record<string, unknown> = CHILD_TABLES[table] ? {} : { userId };
        for (const [c, kind] of Object.entries(cols)) {
          const v = row[c];
          if (c === "id") out.id = id;
          else if (v === null) out[c] = null;
          else if (typeof kind === "object" && "ref" in kind) {
            const target = ids[kind.ref].get(v);
            if (!target && !kind.loose) throw new ActionError(`File sao lưu thiếu dữ liệu liên quan (${table}.${c})`);
            out[c] = target ?? null;
          } else out[c] = kind === "date" || kind === "date?" ? toInstant(new Date(v)) : v;
        }
        if (table === "Debt" && typeof out.note === "string") {
          out.note = out.note.replace(/\[tx_id:\s*([\w-]+)\]/g, (tag, old) => (txIds.has(old) ? `[tx_id:${txIds.get(old)}]` : tag));
        }
        rows.push(out);
      }
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) await orm[table].createAndCount(rows.slice(i, i + INSERT_CHUNK));
      counts[table] = tables[table].length;
    }
  });

  const rules = parsed.data.categoryRules.flatMap((r) => {
    const categoryId = ids.Category.get(r.categoryId);
    return categoryId ? [{ keyword: r.keyword, txType: r.txType, categoryId }] : [];
  });
  await upsertCategoryRules(userId, rules).catch((err) => console.error("[backup] Không khôi phục được quy tắc:", err?.message));
  return counts;
}
