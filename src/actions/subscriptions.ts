"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toInstant, toDate, serializeData, getVNDateParts } from "@/lib/utils";
import { isTransfer } from "@/lib/finance";
import { toCents } from "@/lib/money";
import { ActionError, actionErrorMessage, lockOwnedRow } from "@/lib/optimistic-update";
import { postSubscriptionPayment } from "@/lib/recurring-post";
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
  type SubscriptionInput,
} from "@/schemas/subscription";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

function revalidateSubscriptionPaths(withTransactions = false) {
  revalidatePath("/income");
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
  const subIds = subs.map((s) => s.id as string);
  const [prices, members] = subIds.length
    ? ((await Promise.all([
        db.orm.public.SubscriptionPrice.where((p: any) => p.subscriptionId.in(subIds)).orderBy((p) => p.changedAt.asc()).all(),
        db.orm.public.SubscriptionMember.where((m: any) => m.subscriptionId.in(subIds)).all(),
      ])) as any[][])
    : [[], []];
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
      autoPost: Boolean(s.autoPost),
      prices: prices
        .filter((p) => p.subscriptionId === s.id)
        .map((p) => ({ amount: Number(p.amount), currency: p.currency as string, changedAt: toDate(p.changedAt).toISOString() })),
      members: members.filter((m) => m.subscriptionId === s.id).map((m) => ({ person: m.person as string, shareAmount: Number(m.shareAmount) })),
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
    autoPost: d.autoPost,
  };
}

async function saveMembers(t: any, subscriptionId: string, members: SubscriptionInput["members"]) {
  await t.orm.public.SubscriptionMember.where({ subscriptionId }).deleteAndCount();
  if (members.length === 0) return;
  await t.orm.public.SubscriptionMember.createAndCount(
    members.map((m) => ({ subscriptionId, person: m.person, shareAmount: String(m.shareAmount) }))
  );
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
    await db.transaction(async (t: any) => {
      const created = await t.orm.public.Subscription.create({
        ...toDbData(parsed.data),
        billingDay: resolveBillingDay(parsed.data),
        userId,
      });
      await saveMembers(t, created.id, parsed.data.members);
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

  const refError = await assertOwnedRefs(userId, parsed.data.walletId, parsed.data.categoryId);
  if (refError) return { error: refError };

  try {
    await db.transaction(async (t: any) => {
      const old = await lockOwnedRow<any>(t.orm.public.Subscription, id, userId);
      if (!old) throw new ActionError("Không tìm thấy gói đăng ký");
      const { amount, currency } = parsed.data;
      if (toCents(old.amount) !== toCents(amount) || old.currency !== currency) {
        // Lần đổi giá đầu tiên: ghi cả giá cũ để có mốc so sánh
        const history = t.orm.public.SubscriptionPrice;
        if (!(await history.select("id").where({ subscriptionId: id }).first())) {
          await history.create({ subscriptionId: id, amount: String(old.amount), currency: old.currency, changedAt: old.createdAt });
        }
        await history.create({ subscriptionId: id, amount: String(amount), currency });
      }
      await t.orm.public.Subscription.where({ id, userId }).update({
        ...toDbData(parsed.data),
        billingDay: resolveBillingDay(parsed.data),
      });
      await saveMembers(t, id, parsed.data.members);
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

export async function markSubscriptionPaid(formData: FormData) {
  const userId = await getUserId();
  const parsed = MarkSubscriptionPaidSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };
  const res = await postSubscriptionPayment(userId, parsed.data);
  if ("error" in res) return res;
  revalidateSubscriptionPaths(true);
  return res;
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
