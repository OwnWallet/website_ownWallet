"use client";

import { useMemo, useState, useTransition } from "react";
import {
  AlarmClock,
  Bot,
  CalendarClock,
  CheckCircle2,
  DollarSign,
  ExternalLink,
  Pause,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Trash2,
  Wallet,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { FitAmount } from "@/components/ui/fit-amount";
import { cn, formatCurrency, formatDate } from "@/lib/utils";
import {
  deleteSubscription,
  setSubscriptionStatus,
  skipSubscriptionPeriod,
  updateUsdExchangeRate,
} from "@/actions/subscriptions";
import {
  SUBSCRIPTION_CYCLE_LABEL,
  SUBSCRIPTION_GROUPS,
  SUBSCRIPTION_GROUP_META,
  SUBSCRIPTION_STATUS_META,
  classifyUrgency,
  daysUntilBilling,
  isBillable,
  isSafeHttpUrl,
  toMonthlyEquivalentVnd,
  toVndAmount,
  type NextMonthForecast,
  type SubscriptionGroup,
  type SubscriptionUrgency,
} from "@/lib/subscriptions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SubscriptionFormDialog } from "./SubscriptionFormDialog";
import { MarkPaidDialog } from "./MarkPaidDialog";
import { ForecastPanel } from "./ForecastPanel";
import type { CategoryOption, SubscriptionRow, WalletOption } from "./types";

type StatusTab = "LIVE" | "TRIAL" | "PAUSED" | "CANCELLED" | "ALL";

const STATUS_TABS: { key: StatusTab; label: string }[] = [
  { key: "LIVE", label: "Đang dùng" },
  { key: "TRIAL", label: "Dùng thử" },
  { key: "PAUSED", label: "Tạm dừng" },
  { key: "CANCELLED", label: "Đã hủy" },
  { key: "ALL", label: "Tất cả" },
];

const URGENCY_STYLE: Record<SubscriptionUrgency, { text: string; chip: string }> = {
  OVERDUE: { text: "Quá hạn", chip: "bg-rose-600 text-white border-rose-600" },
  DUE_TODAY: { text: "Hôm nay", chip: "bg-rose-50 text-rose-700 border-rose-300" },
  URGENT: { text: "Sắp đến hạn", chip: "bg-amber-50 text-amber-800 border-amber-300" },
  UPCOMING_WEEK: { text: "Trong tuần", chip: "bg-sky-50 text-sky-800 border-sky-300" },
  UPCOMING_MONTH: { text: "Trong tháng", chip: "bg-slate-50 text-slate-700 border-slate-300" },
  LATER: { text: "", chip: "bg-white text-slate-600 border-slate-200" },
  INACTIVE: { text: "", chip: "bg-white text-slate-500 border-slate-200" },
};

function dueLabel(days: number): string {
  if (days < 0) return `Quá hạn ${-days} ngày`;
  if (days === 0) return "Đến hạn hôm nay";
  if (days === 1) return "Ngày mai";
  return `Còn ${days} ngày`;
}

export function SubscriptionsClient({
  subscriptions,
  wallets,
  categories,
  usdToVndRate,
  forecast,
  nowIso,
}: {
  subscriptions: SubscriptionRow[];
  wallets: WalletOption[];
  categories: CategoryOption[];
  usdToVndRate: number;
  forecast: NextMonthForecast;
  nowIso: string;
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const [tab, setTab] = useState<StatusTab>("LIVE");
  const [groupFilter, setGroupFilter] = useState<SubscriptionGroup | "ALL">("ALL");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SubscriptionRow | null>(null);
  const [paying, setPaying] = useState<SubscriptionRow | null>(null);
  const [deleting, setDeleting] = useState<SubscriptionRow | null>(null);
  const [rateDraft, setRateDraft] = useState<string>(String(usdToVndRate));
  const [isPending, startTransition] = useTransition();

  const enriched = useMemo(
    () =>
      subscriptions.map((s) => ({
        ...s,
        vnd: toVndAmount(s, usdToVndRate),
        monthlyVnd: toMonthlyEquivalentVnd(s, usdToVndRate),
        days: daysUntilBilling(s.nextBillingDate, now),
        urgency: classifyUrgency(s, now),
      })),
    [subscriptions, usdToVndRate, now]
  );

  const billable = enriched.filter((s) => isBillable(s));
  const monthlyTotal = billable.reduce((sum, s) => sum + s.monthlyVnd, 0);
  const aiMonthly = billable.filter((s) => s.serviceGroup === "AI").reduce((sum, s) => sum + s.monthlyVnd, 0);
  const usdMonthly = billable.filter((s) => s.currency === "USD").reduce((sum, s) => sum + s.monthlyVnd, 0);
  const attention = enriched
    .filter((s) => s.urgency === "OVERDUE" || s.urgency === "DUE_TODAY" || s.urgency === "URGENT" || s.urgency === "UPCOMING_WEEK")
    .sort((a, b) => a.days - b.days);

  const counts: Record<StatusTab, number> = {
    LIVE: enriched.filter((s) => s.status === "ACTIVE").length,
    TRIAL: enriched.filter((s) => s.status === "TRIAL").length,
    PAUSED: enriched.filter((s) => s.status === "PAUSED").length,
    CANCELLED: enriched.filter((s) => s.status === "CANCELLED").length,
    ALL: enriched.length,
  };

  const visible = enriched
    .filter((s) =>
      tab === "ALL" ? true : tab === "LIVE" ? s.status === "ACTIVE" : s.status === tab
    )
    .filter((s) => groupFilter === "ALL" || s.serviceGroup === groupFilter)
    .sort((a, b) => a.days - b.days);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const runAction = (fn: () => Promise<any>, ok: string) =>
    startTransition(async () => {
      const res = await fn();
      if (res?.success) toast.success(ok);
      else toast.error(typeof res?.error === "string" ? res.error : "Thao tác thất bại");
    });

  const saveRate = () => {
    const n = Number(rateDraft.replace(/[^\d]/g, ""));
    if (!n || n === usdToVndRate) return;
    const fd = new FormData();
    fd.set("rate", String(n));
    startTransition(async () => {
      const res = await updateUsdExchangeRate(fd);
      if ("success" in res && res.success) toast.success(`Tỷ giá mặc định: ${n.toLocaleString("vi-VN")} ₫/$`);
      else {
        const err = (res as any).error;
        toast.error(typeof err === "string" ? err : err?.rate?.[0] ?? "Tỷ giá không hợp lệ");
        setRateDraft(String(usdToVndRate));
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2">
          <DollarSign size={15} className="text-emerald-600 shrink-0" />
          <label htmlFor="usd-rate" className="text-xs font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
            Tỷ giá USD mặc định
          </label>
          <input id="usd-rate" inputMode="numeric" value={rateDraft}
            onChange={(e) => setRateDraft(e.target.value)}
            onBlur={saveRate}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveRate(); } }}
            className="w-24 bg-transparent text-sm font-bold tabular-nums text-right focus:outline-none border-b border-dashed border-slate-300 focus:border-violet-500"
            aria-describedby="usd-rate-unit" />
          <span id="usd-rate-unit" className="text-xs text-slate-600 dark:text-slate-400">₫/$</span>
        </div>
        <button type="button" onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white cursor-pointer shadow-sm">
          <Plus size={16} /> Thêm gói đăng ký
        </button>
      </div>

      {/* Tổng quan */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard icon={<CalendarClock size={16} className="text-violet-600" />} label="Chi cố định / tháng"
          value={formatCurrency(monthlyTotal)} hint={`${billable.length} gói đang tính phí`} />
        <SummaryCard icon={<Wallet size={16} className="text-slate-700" />} label="Ước tính cả năm"
          value={formatCurrency(monthlyTotal * 12)} hint="Quy đổi theo tỷ giá hiện tại" />
        <SummaryCard icon={<Bot size={16} className="text-violet-600" />} label="AI & LLM / tháng"
          value={formatCurrency(aiMonthly)}
          hint={monthlyTotal > 0 ? `${Math.round((aiMonthly / monthlyTotal) * 100)}% chi cố định` : "—"} />
        <SummaryCard icon={<AlarmClock size={16} className="text-rose-600" />} label="Cần chú ý (≤ 7 ngày)"
          value={String(attention.length)}
          hint={usdMonthly > 0 ? `Trả bằng USD: ${formatCurrency(usdMonthly)}/tháng` : "Không có gói USD"}
          tone={attention.some((a) => a.days <= 0) ? "danger" : undefined} />
      </div>

      {/* Nhắc thời hạn trả */}
      {attention.length > 0 && (
        <section aria-labelledby="due-title" className="rounded-2xl border border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 dark:border-amber-800 p-4 space-y-2">
          <h2 id="due-title" className="font-bold text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2">
            <AlarmClock size={16} className="shrink-0" /> Sắp đến hạn trả
          </h2>
          <ol className="space-y-1.5">
            {attention.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-card border border-border px-3 py-2">
                <span className={cn("text-xs font-bold px-2 py-0.5 rounded-md border whitespace-nowrap", URGENCY_STYLE[s.urgency].chip)}>
                  {dueLabel(s.days)}
                </span>
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-50 min-w-0 truncate flex-1">
                  {s.name}
                  <span className="ml-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 tabular-nums">{formatDate(s.nextBillingDate)}</span>
                  {s.status === "TRIAL" && (
                    <span className="ml-1.5 text-xs font-semibold text-sky-700">
                      · hết dùng thử{s.autoRenew ? " — sẽ tự tính phí" : ""}
                    </span>
                  )}
                </span>
                <span className="text-sm font-bold tabular-nums">{formatCurrency(s.vnd)}</span>
                <button type="button" onClick={() => setPaying(s)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer">
                  <CheckCircle2 size={13} /> Đã thanh toán
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Bộ lọc */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1" role="tablist" aria-label="Lọc theo trạng thái">
          {STATUS_TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors",
                tab === t.key ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900" : "text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              )}>
              {t.label} <span className="tabular-nums opacity-80">({counts[t.key]})</span>
            </button>
          ))}
        </div>
        <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value as SubscriptionGroup | "ALL")}
          aria-label="Lọc theo nhóm"
          className="rounded-xl border border-border bg-card px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <option value="ALL">Mọi nhóm</option>
          {SUBSCRIPTION_GROUPS.map((g) => (
            <option key={g} value={g}>{SUBSCRIPTION_GROUP_META[g].label}</option>
          ))}
        </select>
      </div>

      {/* Danh sách */}
      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
          <CalendarClock size={28} className="mx-auto text-slate-400" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {enriched.length === 0 ? "Chưa có gói đăng ký nào" : "Không có gói nào khớp bộ lọc"}
          </p>
          {enriched.length === 0 && (
            <>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Thêm ChatGPT, Claude, Cursor, Netflix, tiền nhà... để được nhắc hạn trả và dự tính chi phí tháng sau.
              </p>
              <button type="button" onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold bg-violet-600 hover:bg-violet-700 text-white cursor-pointer">
                <Plus size={15} /> Thêm gói đầu tiên
              </button>
            </>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visible.map((s) => {
            const meta = SUBSCRIPTION_GROUP_META[s.serviceGroup];
            const live = s.status === "ACTIVE" || s.status === "TRIAL";
            return (
              <li key={s.id} className={cn("rounded-2xl border border-border bg-card p-4 space-y-3", !live && "opacity-75")}>
                <div className="flex items-start gap-3">
                  <span className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0"
                    style={{ background: meta.color }} aria-hidden="true">
                    {s.name.trim().charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-sm text-slate-900 dark:text-slate-50 truncate">{s.name}</p>
                    <div className="flex flex-wrap gap-1 mt-1">
                      <span className={cn("text-xs font-semibold px-1.5 py-0.5 rounded-md border", meta.chip)}>{meta.label}</span>
                      <span className={cn("text-xs font-semibold px-1.5 py-0.5 rounded-md border", SUBSCRIPTION_STATUS_META[s.status].chip)}>
                        {SUBSCRIPTION_STATUS_META[s.status].label}
                      </span>
                      {!s.autoRenew && live && (
                        <span className="text-xs font-semibold px-1.5 py-0.5 rounded-md border border-slate-300 text-slate-700">Không tự gia hạn</span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-extrabold text-base tabular-nums text-slate-900 dark:text-slate-50">
                      <FitAmount>
                        {s.currency === "USD"
                          ? `$${s.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                          : formatCurrency(s.amount)}
                      </FitAmount>
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      / {SUBSCRIPTION_CYCLE_LABEL[s.billingCycle]}
                      {s.currency === "USD" && <> ≈ {formatCurrency(s.vnd)}</>}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-300">
                  {live ? (
                    <span className={cn("font-semibold px-1.5 py-0.5 rounded-md border tabular-nums", URGENCY_STYLE[s.urgency].chip)}>
                      Hạn {formatDate(s.nextBillingDate)} · {dueLabel(s.days)}
                    </span>
                  ) : (
                    <span className="tabular-nums">Hạn gần nhất {formatDate(s.nextBillingDate)}</span>
                  )}
                  {s.billingCycle !== "MONTHLY" && isBillable(s) && (
                    <span className="tabular-nums">≈ {formatCurrency(s.monthlyVnd)}/tháng</span>
                  )}
                  {s.walletName && <span>Thẻ/ví: <b>{s.walletName}</b></span>}
                  {s.lastPaidAt && <span className="tabular-nums">Trả lần cuối {formatDate(s.lastPaidAt)}</span>}
                </div>

                {s.note && <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-line line-clamp-3">{s.note}</p>}

                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-border">
                  {live && (
                    <>
                      <ActionButton onClick={() => setPaying(s)} tone="success" icon={<CheckCircle2 size={13} />}>Đã thanh toán</ActionButton>
                      <ActionButton disabled={isPending} icon={<SkipForward size={13} />}
                        onClick={() => runAction(() => skipSubscriptionPeriod(s.id), `Đã bỏ qua kỳ này của ${s.name}`)}>
                        Bỏ qua kỳ
                      </ActionButton>
                      <ActionButton disabled={isPending} icon={<Pause size={13} />}
                        onClick={() => runAction(() => setSubscriptionStatus(s.id, "PAUSED"), `Đã tạm dừng ${s.name}`)}>
                        Tạm dừng
                      </ActionButton>
                      <ActionButton disabled={isPending} icon={<XCircle size={13} />}
                        onClick={() => runAction(() => setSubscriptionStatus(s.id, "CANCELLED"), `Đã đánh dấu hủy ${s.name}`)}>
                        Đã hủy
                      </ActionButton>
                    </>
                  )}
                  {!live && (
                    <ActionButton disabled={isPending} icon={<Play size={13} />}
                      onClick={() => runAction(() => setSubscriptionStatus(s.id, "ACTIVE"), `Đã kích hoạt lại ${s.name}`)}>
                      Dùng lại
                    </ActionButton>
                  )}
                  <ActionButton icon={<Pencil size={13} />} onClick={() => { setEditing(s); setFormOpen(true); }}>Sửa</ActionButton>
                  {isSafeHttpUrl(s.cancelUrl) && (
                    <a href={s.cancelUrl!} target="_blank" rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-border text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <ExternalLink size={13} /> Quản lý gói
                    </a>
                  )}
                  <button type="button" onClick={() => setDeleting(s)} aria-label={`Xóa ${s.name}`}
                    className="ml-auto p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer">
                    <Trash2 size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ForecastPanel forecast={forecast} />

      {formOpen && (
        <SubscriptionFormDialog
          editing={editing}
          wallets={wallets}
          categories={categories}
          usdToVndRate={usdToVndRate}
          onClose={() => { setFormOpen(false); setEditing(null); }}
        />
      )}
      {paying && (
        <MarkPaidDialog sub={paying} wallets={wallets} categories={categories} usdToVndRate={usdToVndRate} onClose={() => setPaying(null)} />
      )}

      <AlertDialog open={!!deleting} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xóa gói &quot;{deleting?.name}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Gói sẽ bị xóa khỏi danh sách và dự tính. Các giao dịch đã ghi nhận trước đó vẫn giữ nguyên.
              Nếu chỉ ngừng dùng, hãy chọn &quot;Đã hủy&quot; để giữ lịch sử.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleting(null)}>Không xóa</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const target = deleting;
                if (!target) return;
                setDeleting(null);
                runAction(() => deleteSubscription(target.id), `Đã xóa ${target.name}`);
              }}
            >
              Xóa gói
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  hint,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  tone?: "danger";
}) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3 min-w-0">
      <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 flex items-center gap-1.5">{icon}{label}</p>
      <p className={cn("text-xl font-extrabold tabular-nums mt-1", tone === "danger" ? "text-rose-600" : "text-slate-900 dark:text-slate-50")}>
        <FitAmount>{value}</FitAmount>
      </p>
      <p className="text-xs text-slate-600 dark:text-slate-400 truncate">{hint}</p>
    </div>
  );
}

function ActionButton({
  children,
  onClick,
  icon,
  tone,
  disabled,
}: {
  children: React.ReactNode;
  onClick: () => void;
  icon: React.ReactNode;
  tone?: "success";
  disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={cn(
        "inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer disabled:opacity-50",
        tone === "success"
          ? "bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700"
          : "border-border text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
      )}>
      {icon}
      {children}
    </button>
  );
}
