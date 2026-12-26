"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toInstant, toDate, serializeData, getFilterDateRange, getVNDateParts } from "@/lib/utils";
import { toMonthlyAmount } from "@/lib/cash-flow-dates";
import { getOccurrencesInRange } from "@/lib/subscriptions";
import {
  CashFlowSourceSchema,
  CollectCashFlowSchema,
} from "@/schemas/cash-flow";
import { postCashFlow } from "@/lib/recurring-post";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}


export async function getCashFlowSources() {
  const userId = await getUserId();

  const [rawSources, rawWallets, rawCategories, rawInvestments] = await Promise.all([
    db.orm.public.CashFlowSource
      .where((s) => s.userId.eq(userId))
      .orderBy((s) => s.nextExpectedDate.asc())
      .all(),
    db.orm.public.Wallet.where((w) => w.userId.eq(userId)).all(),
    db.orm.public.Category.where((c) => c.userId.eq(userId)).all(),
    db.orm.public.Investment.where((i) => i.userId.eq(userId)).all(),
  ]);

  const sources = serializeData(rawSources);
  const wallets = serializeData(rawWallets);
  const categories = serializeData(rawCategories);
  const investments = serializeData(rawInvestments);

  const walletMap = new Map(wallets.map((w: any) => [w.id, w]));
  const categoryMap = new Map(categories.map((c: any) => [c.id, c]));
  const investMap = new Map(investments.map((i: any) => [i.id, i]));

  const now = new Date();
  // Tháng hiện tại theo giờ VN (không theo múi giờ server)
  const { month: currentMonthVN, year: currentYear } = getVNDateParts(now);

  const thisMonth = getFilterDateRange(currentMonthVN, currentYear);

  let totalMonthlySalary = 0;
  let totalMonthlyInvestmentYield = 0;
  let totalMonthlyRental = 0;
  let totalMonthlyOther = 0;
  let totalMonthlyFixedBills = 0;
  let totalExpectedThisMonth = 0;

  const enrichedSources = sources.map((s: any) => {
    const amt = Number(s.amount);
    const d = toDate(s.nextExpectedDate);
    const cat: any = s.categoryId ? categoryMap.get(s.categoryId) ?? null : null;
    const isBill = Boolean(
      (typeof s.note === "string" && s.note.startsWith("[BILL]")) ||
      cat?.type === "EXPENSE"
    );

    // Tính quy đổi tương đương theo tháng
    const monthlyEquiv = toMonthlyAmount(amt, s.frequency);

    if (s.isActive) {
      if (isBill) {
        totalMonthlyFixedBills += monthlyEquiv;
      } else {
        if (s.type === "SALARY") totalMonthlySalary += monthlyEquiv;
        else if (s.type === "INVESTMENT_DIVIDEND") totalMonthlyInvestmentYield += monthlyEquiv;
        else if (s.type === "RENTAL") totalMonthlyRental += monthlyEquiv;
        else totalMonthlyOther += monthlyEquiv;

        // Khoản dự kiến về trong tháng này
        // (khoản tuần / 2 tuần có thể về nhiều lần)
        totalExpectedThisMonth +=
          amt * getOccurrencesInRange(d, s.frequency, s.dayOfMonth, thisMonth.from, thisMonth.to).length;
      }
    }

    return {
      ...s,
      isBill,
      amount: amt,
      nextExpectedDate: d.toISOString(),
      wallet: s.walletId ? walletMap.get(s.walletId) ?? null : null,
      category: cat,
      investment: s.investmentId ? investMap.get(s.investmentId) ?? null : null,
    };
  });

  const totalMonthlyExpectedInflows =
    totalMonthlySalary + totalMonthlyInvestmentYield + totalMonthlyRental + totalMonthlyOther;

  // Lọc các dòng tiền sắp về trong 30 ngày tới (từ hôm nay, không lấy quá khứ xa)
  const thirtyDaysAhead = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  // Cho phép hiển thị khoản quá hạn tối đa 7 ngày trước hôm nay
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  sevenDaysAgo.setHours(0, 0, 0, 0);
  const upcomingInflows = enrichedSources
    .filter((s: any) => {
      if (!s.isActive) return false;
      const d = toDate(s.nextExpectedDate);
      return d >= sevenDaysAgo && d <= thirtyDaysAhead;
    })
    .sort((a: any, b: any) => toDate(a.nextExpectedDate).getTime() - toDate(b.nextExpectedDate).getTime());

  return {
    sources: enrichedSources,
    upcomingInflows,
    summary: {
      totalMonthlySalary: totalMonthlySalary,
      totalMonthlyInvestmentYield: totalMonthlyInvestmentYield,
      totalMonthlyRental: totalMonthlyRental,
      totalMonthlyOther: totalMonthlyOther,
      totalMonthlyFixedBills: totalMonthlyFixedBills,
      totalMonthlyExpectedInflows: totalMonthlyExpectedInflows,
      totalExpectedThisMonth: totalExpectedThisMonth,
      activeCount: enrichedSources.filter((s: any) => s.isActive).length,
      totalCount: enrichedSources.length,
    },
    wallets,
    categories,
    investments,
  };
}

export async function createCashFlowSource(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = CashFlowSourceSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  // Xác thực quyền sở hữu các tài nguyên liên kết để chống IDOR
  if (parsed.data.walletId) {
    const w = await db.orm.public.Wallet.where({ id: parsed.data.walletId, userId }).first();
    if (!w) return { error: { walletId: ["Tài khoản ví không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }
  if (parsed.data.categoryId) {
    const c = await db.orm.public.Category.where({ id: parsed.data.categoryId, userId }).first();
    if (!c) return { error: { categoryId: ["Danh mục không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }
  if (parsed.data.investmentId) {
    const inv = await db.orm.public.Investment.where({ id: parsed.data.investmentId, userId }).first();
    if (!inv) return { error: { investmentId: ["Khoản đầu tư không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }

  await db.orm.public.CashFlowSource.create({
    name: parsed.data.name,
    amount: String(parsed.data.amount),
    type: parsed.data.type,
    frequency: parsed.data.frequency,
    dayOfMonth: parsed.data.dayOfMonth ?? null,
    nextExpectedDate: toInstant(parsed.data.nextExpectedDate),
    isActive: parsed.data.isActive ?? true,
    note: parsed.data.note ?? null,
    walletId: parsed.data.walletId ?? null,
    categoryId: parsed.data.categoryId ?? null,
    investmentId: parsed.data.investmentId ?? null,
    autoPost: parsed.data.autoPost,
    userId,
  });

  revalidatePath("/income");
  revalidatePath("/dashboard");
  return { success: true };
}


export async function updateCashFlowSource(id: string, formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = CashFlowSourceSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };

  const existing = await db.orm.public.CashFlowSource.where({ id, userId }).first();
  if (!existing) return { error: "Không tìm thấy nguồn dòng tiền" };

  // Xác thực quyền sở hữu các tài nguyên liên kết để chống IDOR
  if (parsed.data.walletId) {
    const w = await db.orm.public.Wallet.where({ id: parsed.data.walletId, userId }).first();
    if (!w) return { error: { walletId: ["Tài khoản ví không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }
  if (parsed.data.categoryId) {
    const c = await db.orm.public.Category.where({ id: parsed.data.categoryId, userId }).first();
    if (!c) return { error: { categoryId: ["Danh mục không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }
  if (parsed.data.investmentId) {
    const inv = await db.orm.public.Investment.where({ id: parsed.data.investmentId, userId }).first();
    if (!inv) return { error: { investmentId: ["Khoản đầu tư không hợp lệ hoặc không thuộc quyền sở hữu"] } };
  }

  await db.orm.public.CashFlowSource.where({ id, userId }).update({
    name: parsed.data.name,
    amount: String(parsed.data.amount),
    type: parsed.data.type,
    frequency: parsed.data.frequency,
    dayOfMonth: parsed.data.dayOfMonth ?? null,
    nextExpectedDate: toInstant(parsed.data.nextExpectedDate),
    isActive: parsed.data.isActive ?? true,
    note: parsed.data.note ?? null,
    walletId: parsed.data.walletId ?? null,
    categoryId: parsed.data.categoryId ?? null,
    investmentId: parsed.data.investmentId ?? null,
    autoPost: parsed.data.autoPost,
  });

  revalidatePath("/income");
  revalidatePath("/dashboard");
  return { success: true };
}


export async function toggleCashFlowSource(id: string) {
  const userId = await getUserId();
  const existing = await db.orm.public.CashFlowSource.where({ id, userId }).first();
  if (!existing) return { error: "Không tìm thấy nguồn dòng tiền" };

  const newStatus = !existing.isActive;
  await db.orm.public.CashFlowSource.where({ id, userId }).update({
    isActive: newStatus,
  });

  revalidatePath("/income");
  revalidatePath("/dashboard");
  return { success: true, isActive: newStatus };
}

export async function deleteCashFlowSource(id: string) {
  const userId = await getUserId();
  await db.orm.public.CashFlowSource.where({ id, userId }).delete();

  revalidatePath("/income");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function collectCashFlow(formData: FormData) {
  const userId = await getUserId();
  const parsed = CollectCashFlowSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.flatten().fieldErrors };
  const res = await postCashFlow(userId, parsed.data);
  if ("error" in res) return res;
  for (const path of ["/income", "/wallets", "/dashboard", "/transactions", "/reports"]) revalidatePath(path);
  return res;
}
