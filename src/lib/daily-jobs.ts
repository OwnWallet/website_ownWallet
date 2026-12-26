// Việc chạy mỗi sáng cho từng người dùng. Server-only — chỉ gọi từ route cron đã kiểm tra CRON_SECRET.
import { db } from "@/lib/db";
import { updateInvestmentPrices } from "@/lib/market-prices";
import { saveNetWorthSnapshot } from "@/lib/net-worth-db";
import { daysFromToday, getNoticesForUser } from "@/lib/notices-db";
import { ALREADY_POSTED, postCashFlow, postSubscriptionPayment } from "@/lib/recurring-post";
import { DEFAULT_USD_TO_VND, toVndAmount } from "@/lib/subscriptions";
import { getSystemSetting, setSystemSetting } from "@/lib/system-settings";
import { escapeHtml, isTelegramConfigured, sendTelegramAlertToUser } from "@/lib/telegram";
import { purgeExpiredTrash } from "@/lib/trash";
import { formatCurrency, toDate, toInstant, toVNDateInputValue } from "@/lib/utils";

/** Khoản trễ lâu hơn mức này thường là lịch bị bỏ quên: chỉ nhắc, không tự ghi */
const MAX_LATE_DAYS = 35;
/** Khoản hằng tuần trễ 35 ngày là 6 kỳ */
const MAX_CATCH_UP = 6;

const isDue = (at: unknown) => {
  const days = daysFromToday(at);
  return days <= 0 && days >= -MAX_LATE_DAYS;
};

/** Tự ghi các khoản đã bật "Tự ghi khi đến ngày". Mỗi kỳ chỉ ghi một lần nhờ bước "chiếm kỳ" trong recurring-post. */
export async function autoPostDue(userId: string): Promise<{ posted: string[]; failed: string[] }> {
  const posted: string[] = [];
  const failed: string[] = [];
  const [sources, subs, user] = (await Promise.all([
    db.orm.public.CashFlowSource.where({ userId, isActive: true, autoPost: true }).all(),
    db.orm.public.Subscription.where({ userId, status: "ACTIVE", autoRenew: true, autoPost: true }).all(),
    db.orm.public.User.select("usdToVndRate").where({ id: userId }).first(),
  ])) as [any[], any[], any];

  const postAll = async (name: string, amount: number, firstDue: unknown, post: (paidAt: Date) => Promise<{ error: string } | { next: string | null }>) => {
    let due: unknown = firstDue;
    for (let i = 0; i < MAX_CATCH_UP && due && isDue(due); i++) {
      const res = await post(toDate(due as any)).catch((err) => {
        console.error("[cron] Tự ghi lỗi:", (err as Error)?.message);
        return { error: "Lỗi khi ghi" };
      });
      if ("error" in res) {
        // Lần chạy khác đã ghi kỳ này
        if (res.error === ALREADY_POSTED) return;
        failed.push(`${name}: ${res.error}`);
        return;
      }
      posted.push(`${name} ${formatCurrency(amount)}`);
      due = res.next && new Date(res.next);
    }
  };

  for (const s of sources) {
    if (!s.walletId) continue;
    await postAll(s.name, Number(s.amount), s.nextExpectedDate, async (receivedDate) => {
      const res = await postCashFlow(userId, { sourceId: s.id, actualAmount: Number(s.amount), walletId: s.walletId, receivedDate }, receivedDate);
      return "error" in res ? res : { next: res.isCompleted ? null : res.nextExpectedDate };
    });
  }
  const rate = Number(user?.usdToVndRate) || DEFAULT_USD_TO_VND;
  for (const s of subs) {
    if (!s.walletId) continue;
    const amount = Math.round(toVndAmount({ amount: Number(s.amount), currency: s.currency, exchangeRate: s.exchangeRate == null ? null : Number(s.exchangeRate) }, rate));
    await postAll(s.name, amount, s.nextBillingDate, async (paidDate) => {
      const res = await postSubscriptionPayment(userId, { subscriptionId: s.id, actualAmountVnd: amount, walletId: s.walletId, categoryId: null, paidDate, convertTrialToActive: false }, paidDate);
      return "error" in res ? res : { next: res.nextBillingDate };
    });
  }
  return { posted, failed };
}

/** Mỗi bước độc lập: một bước lỗi không chặn bước sau */
export async function runDailyJobs(userId: string): Promise<{ posted: number; failed: number; errors: string[] }> {
  const errors: string[] = [];
  const step = async <T>(name: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch (err) {
      console.error(`[cron] ${name}:`, (err as Error)?.message);
      errors.push(name);
      return null;
    }
  };

  const auto = (await step("auto-post", () => autoPostDue(userId))) ?? { posted: [], failed: [] };
  await step("prices", () => updateInvestmentPrices(userId));
  await step("snapshot", () => saveNetWorthSnapshot(userId));
  await step("trash", () => purgeExpiredTrash(userId));
  await step("telegram", () => sendMorningMessage(userId, auto));
  return { posted: auto.posted.length, failed: auto.failed.length, errors };
}

async function sendMorningMessage(userId: string, auto: { posted: string[]; failed: string[] }): Promise<void> {
  if (!isTelegramConfigured() || !(await db.orm.public.TelegramLink.select("id").where({ userId }).first())) return;
  // Vercel có thể gọi cron hai lần trong ngày: lời nhắc chỉ gửi một lần, còn khoản vừa ghi thì luôn báo
  const key = `DAILY_ALERT:${userId}`;
  const today = toVNDateInputValue();
  const notices = (await getSystemSetting(key)) === today ? [] : (await getNoticesForUser(userId)).filter((n) => n.level !== "info");
  const list = (title: string, rows: string[]) => (rows.length > 0 ? `<b>${title}</b>\n${rows.slice(0, 15).map((r) => `• ${escapeHtml(r)}`).join("\n")}` : "");
  const text = [
    list("Đã tự ghi", auto.posted),
    list("Không tự ghi được", auto.failed),
    list("Cần chú ý hôm nay", notices.map((n) => `${n.title}: ${n.detail}`)),
  ].filter(Boolean).join("\n\n");
  if (!text) return;
  const res = await sendTelegramAlertToUser(userId, text);
  if (!res.ok) throw new Error(res.error);
  await setSystemSetting(key, today);
}

export async function purgeOldCodes(): Promise<void> {
  await db.orm.public.OneTimeCode.where((c: any) => c.expiresAt.lt(toInstant(new Date(Date.now() - 86_400_000)))).deleteAndCount();
}
