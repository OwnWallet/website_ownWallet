"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toInstant, toDate, serializeData, getVNDateParts } from "@/lib/utils";
import { formatTransactionNote } from "@/lib/constants";
import { isTransfer } from "@/lib/finance";
import { ActionError, actionErrorMessage } from "@/lib/optimistic-update";
import {
  DEFAULT_USD_TO_VND,
  advanceBillingDate,
  computeNextMonthForecast,
  getUpcomingSubscriptions,
  isDueForBadge,
  vnMonthStart,
  vnYearMonth,
  type ForecastCashFlowSource,
  type SubscriptionLike,
} from "@/lib/subscriptions";
import {
  MarkSubscriptionPaidSchema,
  SubscriptionSchema,
  SubscriptionStatusSchema,
  UpdateExchangeRateSchema,
} from "@/schemas/subscription";

/** Tag ghi vào giao dịch khi đánh dấu "Đã thanh toán" gói đăng ký */
const SUBSCRIPTION_TX_TAG = "Gói đăng ký";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

function revalidateSubscriptionPaths(withTransactions = false) {
  revalidatePath("/subscriptions");
  revalidatePath("/dashboard");
  // Badge trên Sidebar nằm ở layout (app)
  revalidatePath("/", "layout");
  if (withTransactions) {
    revalidatePath("/transactions");
    revalidatePath("/wallets");
    revalidatePath("/reports");
    revalidatePath("/budget");
  }
}

function toSubscriptionLike(s: any, walletName?: string | null): SubscriptionLike {
  return {
    id: s.id,
    name: s.name,
    provider: s.provider ?? null,
    serviceGroup: s.serviceGroup,
    amount: Number(s.amount),
    currency: s.currency,
    exchangeRate: s.exchangeRate === null || s.exchangeRate === undefined ? null : Number(s.exchangeRate),
    billingCycle: s.billingCycle,
    billingDay: s.billingDay ?? null,
    nextBillingDate: toDate(s.nextBillingDate),
    remindDaysBefore: Number(s.remindDaysBefore ?? 3),
    autoRenew: Boolean(s.autoRenew),
    status: s.status,
    categoryId: s.categoryId ?? null,
    walletId: s.walletId ?? null,
    walletName: walletName ?? null,
  };
}

async function getUserUsdRate(userId: string): Promise<number> {
  const user = await db.orm.public.User.select("usdToVndRate").where({ id: userId }).first();
  const rate = Number((user as any)?.usdToVndRate);
  return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_USD_TO_VND;
}

/** Kiểm tra ví / danh mục thuộc người dùng (chặn gắn id của người khác) */
async function assertOwnedRefs(userId: string, walletId?: string | null, categoryId?: string | null) {
  const [wallet, category] = await Promise.all([
    walletId ? db.orm.public.Wallet.select("id").where({ id: walletId, userId }).first() : null,
    categoryId ? db.orm.public.Category.select("id").where({ id: categoryId, userId }).first() : null,
  ]);
  if (walletId && !wallet) return "Không tìm thấy ví / thẻ thanh toán";
  if (categoryId && !category) return "Không tìm thấy danh mục";
  return null;
}

// ─── Đọc dữ liệu ────────────────────────────────────────────────────────────

export async function getSubscriptionsPageData() {
  const userId = await getUserId();
  const now = new Date();
  const cur = vnYearMonth(now);
  // Lịch sử chi tiêu: từ đầu tháng T-3 (giờ VN) tới nay
  const historyStart = vnMonthStart(cur.year, cur.month - 3);
  const { month: vnMonth, year: vnYear } = getVNDateParts(now);

  const [rawSubs, rawWallets, rawCategories, rawSources, rawInstallments, rawDebts, rawTxs, rawBudgets, usdRate] =
    await Promise.all([
      db.orm.public.Subscription.where({ userId }).orderBy((s) => s.nextBillingDate.asc()).all(),
      db.orm.public.Wallet.where({ userId }).all(),
      db.orm.public.Category.where({ userId }).all(),
      db.orm.public.CashFlowSource.where({ userId }).all(),
      db.orm.public.CardInstallment.where({ userId }).all(),
      db.orm.public.Debt.where({ userId, direction: "OWE" }).all(),
      db.orm.public.Transaction
        .select("amount", "type", "recordedAt", "note", "categoryId")
        .where({ userId })
        .where((t) => t.recordedAt.gte(toInstant(historyStart)))
        .all(),
      db.orm.public.Budget.where({ userId, month: vnMonth, year: vnYear }).all(),
      getUserUsdRate(userId),
    ]);

  const subs = serializeData<any[]>(rawSubs);
  const wallets = serializeData<any[]>(rawWallets);
  const categories = serializeData<any[]>(rawCategories);
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  const subscriptionLikes = subs.map((s) => toSubscriptionLike(s, s.walletId ? walletMap.get(s.walletId)?.name : null));

  const sources: ForecastCashFlowSource[] = serializeData<any[]>(rawSources).map((s) => {
    const cat = s.categoryId ? categoryMap.get(s.categoryId) : null;
    return {
      id: s.id,
      name: s.name,
      amount: Number(s.amount),
      frequency: s.frequency,
      dayOfMonth: s.dayOfMonth ?? null,
      nextExpectedDate: toDate(s.nextExpectedDate),
      isActive: Boolean(s.isActive),
      isBill: Boolean((typeof s.note === "string" && s.note.startsWith("[BILL]")) || cat?.type === "EXPENSE"),
      categoryId: s.categoryId ?? null,
    };
  });

  const forecast = computeNextMonthForecast({
    now,
    usdToVndRate: usdRate,
    subscriptions: subscriptionLikes,
    cashFlowSources: sources,
    installments: serializeData<any[]>(rawInstallments).map((i) => {
      const w = walletMap.get(i.walletId);
      return {
        id: i.id,
        name: i.name,
        principal: Number(i.principal),
        months: Number(i.months),
        feeAmount: Number(i.feeAmount ?? 0),
        startDate: toDate(i.startDate),
        walletName: w?.name ?? null,
        statementDay: w?.statementDay ?? null,
      };
    }),
    debts: serializeData<any[]>(rawDebts).map((d) => ({
      id: d.id,
      person: d.person,
      amount: Number(d.amount),
      paidAmount: Number(d.paidAmount ?? 0),
      direction: d.direction,
      status: d.status,
      dueDate: d.dueDate ? toDate(d.dueDate) : null,
      note: d.note ?? null,
    })),
    transactions: serializeData<any[]>(rawTxs).map((t) => ({
      amount: Number(t.amount),
      type: t.type,
      recordedAt: toDate(t.recordedAt),
      isTransfer: isTransfer(t),
      categoryType: t.categoryId ? categoryMap.get(t.categoryId)?.type ?? null : null,
    })),
    currentMonthBudgetTotal: serializeData<any[]>(rawBudgets).reduce((s, b) => s + Number(b.limitAmount), 0),
  });

  return {
    usdToVndRate: usdRate,
    subscriptions: subs.map((s) => ({
      ...s,
      amount: Number(s.amount),
      exchangeRate: s.exchangeRate === null || s.exchangeRate === undefined ? null : Number(s.exchangeRate),
      walletName: s.walletId ? walletMap.get(s.walletId)?.name ?? null : null,
      categoryName: s.categoryId ? categoryMap.get(s.categoryId)?.name ?? null : null,
    })),
    wallets: wallets.map((w) => ({ id: w.id, name: w.name, type: w.type, bankName: w.bankName ?? null, isDefault: Boolean(w.isDefault) })),
    categories: categories
      .filter((c) => c.type === "EXPENSE")
      .map((c) => ({ id: c.id, name: c.name, icon: c.icon ?? null })),
    forecast,
    upcoming: getUpcomingSubscriptions(subscriptionLikes, usdRate, now, 20),
  };
}

/** Số gói quá hạn / sắp đến hạn cho badge Sidebar — lỗi (VD bảng chưa migrate) → 0, không làm vỡ layout */
export async function getDueSubscriptionBadgeCount(): Promise<number> {
  try {
    const userId = await getUserId();
    const rows = await db.orm.public.Subscription
      .select("status", "nextBillingDate", "remindDaysBefore")
      .where({ userId })
      .where((s) => s.status.in(["ACTIVE", "TRIAL"]))
      .all();
    const now = new Date();
    return (rows as any[]).filter((r) =>
      isDueForBadge(
        { status: r.status, nextBillingDate: toDate(r.nextBillingDate), remindDaysBefore: Number(r.remindDaysBefore ?? 3) },
        now
      )
    ).length;
  } catch {
    return 0;
  }
}

/** Gói sắp đến hạn cho banner Dashboard — lỗi → null (ẩn banner) */
export async function getUpcomingSubscriptionsForDashboard() {
  try {
    const userId = await getUserId();
    const [rows, usdRate] = await Promise.all([
      db.orm.public.Subscription
        .where({ userId })
        .where((s) => s.status.in(["ACTIVE", "TRIAL"]))
        .all(),
      getUserUsdRate(userId),
    ]);
    const subs = serializeData<any[]>(rows).map((s) => toSubscriptionLike(s));
    const result = getUpcomingSubscriptions(subs, usdRate, new Date(), 3);
    return result.totalCount > 0 ? result : null;
  } catch {
    return null;
  }
}

// ─── Ghi dữ liệu ────────────────────────────────────────────────────────────

function toDbData(d: ReturnType<typeof SubscriptionSchema.parse>) {
  return {
    name: d.name,
    provider: d.provider ?? null,
    serviceGroup: d.serviceGroup,
    amount: String(d.amount),
    currency: d.currency,
    // Tỷ giá riêng chỉ có nghĩa với gói USD
    exchangeRate: d.currency === "USD" && d.exchangeRate ? String(d.exchangeRate) : null,
    billingCycle: d.billingCycle,
    billingDay: d.billingDay ?? null,
    nextBillingDate: toInstant(d.nextBillingDate),
    remindDaysBefore: d.remindDaysBefore,
    autoRenew: d.autoRenew,
    status: d.status,
    cancelUrl: d.cancelUrl ?? null,
    note: d.note?.trim() || null,
    walletId: d.walletId ?? null,
    categoryId: d.categoryId ?? null,
  };
}

/** Ngày thu tiền trong tháng mặc định = ngày (giờ VN) của hạn trả đầu tiên, cho chu kỳ tháng/quý/năm */
function resolveBillingDay(d: ReturnType<typeof SubscriptionSchema.parse>): number | null {
  if (d.billingCycle === "WEEKLY") return null;
  return d.billingDay ?? vnYearMonth(d.nextBillingDate).day;
}

export async function createSubscription(formData: FormData) {
  const userId = await getUserId();
  const parsed = SubscriptionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const refError = await assertOwnedRefs(userId, parsed.data.walletId, parsed.data.categoryId);
  if (refError) return { error: refError };

  try {
    await db.orm.public.Subscription.create({
      ...toDbData(parsed.data),
      billingDay: resolveBillingDay(parsed.data),
      userId,
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidateSubscriptionPaths();
  return { success: true };
}

export async function updateSubscription(id: string, formData: FormData) {
  const userId = await getUserId();
  const parsed = SubscriptionSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const existing = await db.orm.public.Subscription.select("id").where({ id, userId }).first();
  if (!existing) return { error: "Không tìm thấy gói đăng ký" };

  const refError = await assertOwnedRefs(userId, parsed.data.walletId, parsed.data.categoryId);
  if (refError) return { error: refError };

  try {
    await db.orm.public.Subscription.where({ id, userId }).update({
      ...toDbData(parsed.data),
      billingDay: resolveBillingDay(parsed.data),
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidateSubscriptionPaths();
  return { success: true };
}

export async function setSubscriptionStatus(id: string, status: string) {
  const userId = await getUserId();
  const parsed = SubscriptionStatusSchema.safeParse(status);
  if (!parsed.success) return { error: "Trạng thái không hợp lệ" };

  const updated = await db.orm.public.Subscription.where({ id, userId }).update({ status: parsed.data });
  if (!updated) return { error: "Không tìm thấy gói đăng ký" };

  revalidateSubscriptionPaths();
  return { success: true };
}

/** Xóa gói đăng ký — các giao dịch đã ghi nhận trước đó vẫn được giữ nguyên */
export async function deleteSubscription(id: string) {
  const userId = await getUserId();
  const existing = await db.orm.public.Subscription.select("id").where({ id, userId }).first();
  if (!existing) return { error: "Không tìm thấy gói đăng ký" };

  await db.orm.public.Subscription.where({ id, userId }).delete();
  revalidateSubscriptionPaths();
  return { success: true };
}

/**
 * Đánh dấu "Đã thanh toán" kỳ hiện tại: tạo giao dịch CHI (số dư ví tự tính lại qua Transaction,
 * KHÔNG sửa Wallet.balance) và dời hạn trả sang kỳ kế tiếp.
 * Chống bấm 2 lần: chỉ cập nhật khi nextBillingDate vẫn là giá trị vừa đọc.
 */
export async function markSubscriptionPaid(formData: FormData) {
  const userId = await getUserId();
  const parsed = MarkSubscriptionPaidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };
  const data = parsed.data;

  const sub = await db.orm.public.Subscription.where({ id: data.subscriptionId, userId }).first();
  if (!sub) return { error: "Không tìm thấy gói đăng ký" };
  if (sub.status === "CANCELLED" || sub.status === "PAUSED") {
    return { error: "Gói đang tạm dừng / đã hủy — hãy kích hoạt lại trước khi ghi nhận thanh toán" };
  }

  const wallet = await db.orm.public.Wallet.where({ id: data.walletId, userId }).first();
  if (!wallet) return { error: "Không tìm thấy ví / thẻ thanh toán" };

  let categoryId = data.categoryId ?? sub.categoryId ?? null;
  if (categoryId) {
    const cat = await db.orm.public.Category.select("id").where({ id: categoryId, userId }).first();
    if (!cat) categoryId = null;
  }

  const nextDate = advanceBillingDate(toDate(sub.nextBillingDate), sub.billingCycle as any, sub.billingDay);
  const amount = Math.round(data.actualAmountVnd);
  const original =
    sub.currency === "USD" ? ` (${Number(sub.amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} USD)` : "";

  try {
    await db.transaction(async (tx: any) => {
      const claimed = await tx.orm.public.Subscription
        .where({ id: sub.id, userId, status: sub.status, nextBillingDate: sub.nextBillingDate })
        .updateAndCount({
          nextBillingDate: toInstant(nextDate),
          lastPaidAt: toInstant(data.paidDate),
          ...(data.convertTrialToActive && sub.status === "TRIAL" ? { status: "ACTIVE" } : {}),
        });
      if (!claimed) throw new ActionError("Kỳ này vừa được ghi nhận. Vui lòng tải lại trang.");

      let resolvedCategoryId = categoryId;
      if (!resolvedCategoryId) {
        const existingCat = await tx.orm.public.Category.select("id").where({ userId, name: "Hóa đơn" }).first();
        if (existingCat) {
          resolvedCategoryId = existingCat.id;
        } else {
          const anyExpense = await tx.orm.public.Category.select("id").where({ userId, type: "EXPENSE" }).first();
          resolvedCategoryId = anyExpense?.id ?? null;
        }
        if (!resolvedCategoryId) {
          const created = await tx.orm.public.Category.create({
            name: "Hóa đơn",
            type: "EXPENSE",
            color: "#be123c",
            icon: "🧾",
            userId,
          });
          resolvedCategoryId = created.id;
        }
      }

      await tx.orm.public.Transaction.create({
        amount: String(amount),
        type: "EXPENSE",
        note: formatTransactionNote({
          tag: SUBSCRIPTION_TX_TAG,
          description: data.note?.trim() || `Thanh toán gói ${sub.name}${original}`,
        }),
        recordedAt: toInstant(data.paidDate),
        walletId: wallet.id,
        categoryId: resolvedCategoryId,
        userId,
      });
    });
  } catch (err) {
    return { error: actionErrorMessage(err) };
  }

  revalidateSubscriptionPaths(true);
  return {
    success: true,
    name: sub.name,
    amount,
    walletName: wallet.name,
    nextBillingDate: nextDate.toISOString(),
  };
}

/** Bỏ qua kỳ này (VD được tặng / đã trả ngoài ứng dụng) — chỉ dời hạn, không tạo giao dịch */
export async function skipSubscriptionPeriod(id: string) {
  const userId = await getUserId();
  const sub = await db.orm.public.Subscription.where({ id, userId }).first();
  if (!sub) return { error: "Không tìm thấy gói đăng ký" };

  const nextDate = advanceBillingDate(toDate(sub.nextBillingDate), sub.billingCycle as any, sub.billingDay);
  const claimed = await db.orm.public.Subscription
    .where({ id, userId, nextBillingDate: sub.nextBillingDate })
    .updateAndCount({ nextBillingDate: toInstant(nextDate) });
  if (!claimed) return { error: "Kỳ này vừa được cập nhật. Vui lòng tải lại trang." };

  revalidateSubscriptionPaths();
  return { success: true, nextBillingDate: nextDate.toISOString() };
}

export async function updateUsdExchangeRate(formData: FormData) {
  const userId = await getUserId();
  const parsed = UpdateExchangeRateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  await db.orm.public.User.where({ id: userId }).update({ usdToVndRate: String(parsed.data.rate) });
  revalidateSubscriptionPaths();
  return { success: true, rate: parsed.data.rate };
}
