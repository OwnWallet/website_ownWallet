"use client";

import { useState, useTransition } from "react";
import { Landmark, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { closeTermDeposit, deleteTermDeposit, openTermDeposit, rollTermDeposit } from "@/actions/term-deposits";
import { ModalShell, fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { sumMoney } from "@/lib/money";
import { ON_MATURITY, ON_MATURITY_LABEL, daysBetween, depositInterest, maturityDate, type OnMaturity } from "@/lib/term-deposit";
import { cn, formatCurrency, formatDate, formatMetric, toVNDateInputValue } from "@/lib/utils";

export interface DepositRow {
  id: string;
  name: string;
  principal: number;
  annualRate: number;
  termMonths: number;
  openedAt: string;
  maturityAt: string;
  onMaturity: OnMaturity;
  status: string;
  walletId: string | null;
  interestPaid: number;
}
interface WalletOption {
  id: string;
  name: string;
}

type Dialog = { kind: "open" } | { kind: "close" | "roll" | "delete"; row: DepositRow };

const btn = "px-4 py-2.5 rounded-xl text-sm font-semibold cursor-pointer disabled:opacity-60";
const interestOf = (d: DepositRow) => depositInterest(d.principal, d.annualRate, daysBetween(new Date(d.openedAt), new Date(d.maturityAt)));

export function TermDeposits({ deposits, wallets, nowIso }: { deposits: DepositRow[]; wallets: WalletOption[]; nowIso: string }) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const now = new Date(nowIso);
  const active = deposits.filter((d) => d.status === "ACTIVE");
  const closed = deposits.filter((d) => d.status !== "ACTIVE");

  return (
    <section className="card space-y-4 min-w-0" aria-labelledby="deposits-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="deposits-title" className="text-lg font-bold text-foreground">Sổ tiết kiệm có kỳ hạn</h2>
          {active.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Đang gửi {formatCurrency(sumMoney(active.map((d) => d.principal)))}, lãi dự kiến {formatCurrency(sumMoney(active.map(interestOf)))}
            </p>
          )}
        </div>
        <button type="button" onClick={() => setDialog({ kind: "open" })} className="btn-primary py-2.5 px-4 text-sm cursor-pointer">
          <Plus size={16} /> Thêm sổ
        </button>
      </div>

      {active.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có sổ nào đang gửi. Thêm sổ để theo dõi ngày đáo hạn và tiền lãi.</p>
      ) : (
        <ul className="divide-y divide-border">
          {active.map((d) => {
            const daysLeft = daysBetween(now, new Date(d.maturityAt));
            const matured = daysLeft <= 0;
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-semibold truncate">{d.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatMetric(d.annualRate)}%/năm, {d.termMonths} tháng. {ON_MATURITY_LABEL[d.onMaturity]}.
                  </p>
                  <p className={cn("text-xs", matured ? "font-semibold text-amber-800" : "text-muted-foreground")}>
                    {matured ? `Đã đáo hạn ngày ${formatDate(d.maturityAt)}` : `Đáo hạn ${formatDate(d.maturityAt)}, còn ${daysLeft} ngày`}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-bold tabular-nums">{formatCurrency(d.principal)}</p>
                  <p className="text-xs text-emerald-700 tabular-nums">Lãi cuối kỳ +{formatCurrency(interestOf(d))}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {matured && (
                    <button type="button" onClick={() => setDialog({ kind: "roll", row: d })} className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-muted cursor-pointer">
                      Tái tục
                    </button>
                  )}
                  <button type="button" onClick={() => setDialog({ kind: "close", row: d })} className="px-3 py-1.5 rounded-lg border border-border text-xs font-semibold hover:bg-muted cursor-pointer">
                    Tất toán
                  </button>
                  <button type="button" aria-label={`Xóa sổ ${d.name}`} onClick={() => setDialog({ kind: "delete", row: d })} className="p-2 rounded-lg text-muted-foreground hover:text-rose-600 cursor-pointer">
                    <Trash2 size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {closed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-semibold text-muted-foreground">Đã tất toán ({closed.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {closed.map((d) => (
              <li key={d.id} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                <span className="tabular-nums">{formatCurrency(d.principal)}</span>
                <span className="text-emerald-700 tabular-nums">+{formatCurrency(d.interestPaid)}</span>
                <button type="button" aria-label={`Xóa sổ ${d.name}`} onClick={() => setDialog({ kind: "delete", row: d })} className="p-1.5 text-muted-foreground hover:text-rose-600 cursor-pointer">
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {dialog && <DepositDialog dialog={dialog} wallets={wallets} onClose={() => setDialog(null)} />}
    </section>
  );
}

function DepositDialog({ dialog, wallets, onClose }: { dialog: Dialog; wallets: WalletOption[]; onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  const row = dialog.kind === "open" ? null : dialog.row;
  const today = toVNDateInputValue();
  const maturity = row ? toVNDateInputValue(row.maturityAt) : today;

  const [principal, setPrincipal] = useState(0);
  const [rate, setRate] = useState(row ? String(row.annualRate) : "");
  const [months, setMonths] = useState("6");
  const [openedAt, setOpenedAt] = useState(today);
  const [alreadyOpen, setAlreadyOpen] = useState(false);
  const [closeAt, setCloseAt] = useState(maturity < today ? maturity : today);
  const [interest, setInterest] = useState(() => {
    if (!row) return 0;
    if (dialog.kind === "roll" || maturity <= today) return interestOf(row);
    // Rút trước hạn: ngân hàng trả lãi không kỳ hạn, thường quanh 0,1%/năm
    return depositInterest(row.principal, 0.1, daysBetween(new Date(row.openedAt), new Date()));
  });

  const run = (work: () => Promise<{ error?: string }>, done: string) =>
    startTransition(async () => {
      const res = await work();
      if (res.error) toast.error(res.error);
      else {
        toast.success(done);
        onClose();
      }
    });

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (dialog.kind === "open") return run(() => openTermDeposit(fd), "Đã thêm sổ tiết kiệm");
    if (dialog.kind === "close") return run(() => closeTermDeposit(dialog.row.id, fd), `Đã tất toán ${dialog.row.name}`);
    if (dialog.kind === "roll") return run(() => rollTermDeposit(dialog.row.id, fd), `Đã tái tục ${dialog.row.name}`);
    run(() => deleteTermDeposit(dialog.row.id), `Đã xóa ${dialog.row.name}`);
  };

  const title = { open: "Thêm sổ tiết kiệm", close: "Tất toán", roll: "Tái tục", delete: "Xóa sổ" }[dialog.kind] + (row ? ` ${row.name}` : "");
  const start = new Date(`${openedAt}T00:00:00+07:00`);
  const end = openedAt && Number(months) > 0 ? maturityDate(start, Number(months)) : null;

  const walletSelect = (label: string, none: string) => (
    <div>
      <label className={labelClass} htmlFor="dep-wallet">{label}</label>
      <select id="dep-wallet" name="walletId" defaultValue={row?.walletId ?? wallets[0]?.id ?? ""} className={fieldClass}>
        {wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        <option value="">{none}</option>
      </select>
    </div>
  );
  const interestField = (
    <div>
      <label className={labelClass} htmlFor="dep-interest">Tiền lãi thực nhận (₫)</label>
      <SmartCurrencyInput id="dep-interest" name="interest" value={interest} onChangeValue={setInterest} />
    </div>
  );

  return (
    <ModalShell title={title} icon={<Landmark size={18} className="shrink-0 text-primary" />} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {dialog.kind === "open" && (
          <>
            <div>
              <label className={labelClass} htmlFor="dep-name">Tên sổ</label>
              <input id="dep-name" name="name" required maxLength={80} placeholder="VD: Techcombank 6 tháng" className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="dep-principal">Số tiền gửi (₫)</label>
              <SmartCurrencyInput id="dep-principal" name="principal" required value={principal || undefined} onChangeValue={setPrincipal} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="dep-rate">Lãi suất (%/năm)</label>
                <input id="dep-rate" name="annualRate" type="number" step="0.01" min={0} max={50} required value={rate} onChange={(e) => setRate(e.target.value)} className={fieldClass} />
              </div>
              <div>
                <label className={labelClass} htmlFor="dep-term">Kỳ hạn (tháng)</label>
                <input id="dep-term" name="termMonths" type="number" min={1} max={120} required value={months} onChange={(e) => setMonths(e.target.value)} className={fieldClass} />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={labelClass} htmlFor="dep-opened">Ngày gửi</label>
                <input id="dep-opened" name="openedAt" type="date" required max={today} value={openedAt} onChange={(e) => setOpenedAt(e.target.value)} className={fieldClass} />
              </div>
              <div>
                <label className={labelClass} htmlFor="dep-mature">Khi đáo hạn</label>
                <select id="dep-mature" name="onMaturity" defaultValue="CLOSE" className={fieldClass}>
                  {ON_MATURITY.map((m) => <option key={m} value={m}>{ON_MATURITY_LABEL[m]}</option>)}
                </select>
              </div>
            </div>
            {walletSelect("Ví liên kết", "Không chọn ví")}
            <label className="flex items-start gap-2.5 text-sm cursor-pointer">
              <input type="checkbox" name="alreadyOpen" checked={alreadyOpen} onChange={(e) => setAlreadyOpen(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>Sổ đã mở từ trước, không trừ tiền trong ví</span>
            </label>
            {end && principal > 0 && rate !== "" && (
              <p className="rounded-xl bg-muted px-3.5 py-2.5 text-sm">
                Đáo hạn ngày {formatDate(end)}, lãi {formatCurrency(depositInterest(principal, Number(rate), daysBetween(start, end)))}.
              </p>
            )}
          </>
        )}
        {dialog.kind === "close" && (
          <>
            {maturity > today && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
                Sổ chưa đáo hạn nên thường chỉ được lãi không kỳ hạn. Sửa tiền lãi theo số ngân hàng trả.
              </p>
            )}
            {interestField}
            {walletSelect("Ví nhận tiền", "Không cộng vào ví nào")}
            <div>
              <label className={labelClass} htmlFor="dep-at">Ngày tất toán</label>
              <input id="dep-at" name="at" type="date" required max={today} value={closeAt} onChange={(e) => setCloseAt(e.target.value)} className={fieldClass} />
            </div>
          </>
        )}
        {dialog.kind === "roll" && (
          <>
            {interestField}
            <div>
              <label className={labelClass} htmlFor="dep-newrate">Lãi suất kỳ mới (%/năm)</label>
              <input id="dep-newrate" name="annualRate" type="number" step="0.01" min={0} max={50} required value={rate} onChange={(e) => setRate(e.target.value)} className={fieldClass} />
            </div>
            <div>
              <label className={labelClass} htmlFor="dep-mode">Tiền lãi</label>
              <select id="dep-mode" name="mode" defaultValue={dialog.row.onMaturity === "ROLL_PRINCIPAL" ? "ROLL_PRINCIPAL" : "ROLL_ALL"} className={fieldClass}>
                <option value="ROLL_ALL">Nhập vào gốc</option>
                <option value="ROLL_PRINCIPAL">Trả về ví</option>
              </select>
            </div>
          </>
        )}
        {dialog.kind === "delete" && (
          <p className="text-sm">
            Sổ bị xóa hẳn. Giao dịch gửi và tất toán của sổ được chuyển vào thùng rác, số dư ví trở lại như trước.
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <button type="button" onClick={onClose} className={cn(btn, "border border-border hover:bg-muted")}>Hủy</button>
          <button type="submit" disabled={pending} className={cn(btn, "text-white", dialog.kind === "delete" ? "bg-rose-600 hover:bg-rose-700" : "bg-primary hover:bg-primary/90")}>
            {pending ? "Đang lưu..." : { open: "Thêm sổ", close: "Tất toán", roll: "Tái tục", delete: "Xóa sổ" }[dialog.kind]}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
