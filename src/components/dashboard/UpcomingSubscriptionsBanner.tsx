import Link from "next/link";
import { CalendarClock, ChevronRight } from "lucide-react";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import type { UpcomingSubscription } from "@/lib/subscriptions";

function dueText(days: number): string {
  if (days < 0) return `quá hạn ${-days} ngày`;
  if (days === 0) return "hôm nay";
  if (days === 1) return "ngày mai";
  return `còn ${days} ngày`;
}

/** Banner Dashboard: gói đăng ký quá hạn / sắp đến hạn trả (≤ 7 ngày hoặc trong ngưỡng nhắc) */
export function UpcomingSubscriptionsBanner({
  data,
}: {
  data: { items: UpcomingSubscription[]; totalCount: number; totalVnd: number; hasOverdue: boolean };
}) {
  const more = data.totalCount - data.items.length;
  return (
    <Link
      href="/subscriptions"
      className={cn(
        "block rounded-xl border p-3 transition-colors",
        data.hasOverdue
          ? "border-rose-300 bg-rose-50/80 hover:bg-rose-50"
          : "border-violet-200 bg-violet-50/70 hover:bg-violet-50"
      )}
    >
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border",
            data.hasOverdue ? "bg-rose-100 border-rose-200 text-rose-700" : "bg-violet-100 border-violet-200 text-violet-700"
          )}
          aria-hidden="true"
        >
          <CalendarClock size={16} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold text-slate-900">
            {data.totalCount} gói đăng ký sắp đến hạn ·{" "}
            <span className="tabular-nums">{formatCurrency(data.totalVnd)}</span>
          </p>
          <p className="text-xs text-slate-700 truncate">
            {data.items.map((it, i) => (
              <span key={it.id}>
                {i > 0 && " · "}
                <b className={cn(it.daysUntil <= 0 && "text-rose-700")}>{it.name}</b>{" "}
                <span className="tabular-nums">
                  {formatDate(it.nextBillingDate)} ({dueText(it.daysUntil)})
                </span>
              </span>
            ))}
            {more > 0 && ` · +${more} gói khác`}
          </p>
        </div>
        <ChevronRight size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
      </div>
    </Link>
  );
}
