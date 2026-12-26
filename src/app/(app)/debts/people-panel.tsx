"use client";

import { useState, useTransition } from "react";
import { QrCode as QrIcon } from "lucide-react";
import { toast } from "sonner";
import { offsetWithPerson, saveCounterpartyBank } from "@/actions/debt-people";
import { ModalShell, fieldClass, labelClass } from "@/app/(app)/subscriptions/ModalShell";
import { QrCode } from "@/components/ui/qr-code";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import type { PersonBalance } from "@/lib/counterparty";
import { BANKS, guessBankBin, vietQrPayload } from "@/lib/vietqr";
import { cn, formatCurrency } from "@/lib/utils";

export interface PersonRow extends PersonBalance {
  bankBin: string;
  accountNumber: string;
}
export interface MyAccount {
  id: string;
  name: string;
  bankName: string | null;
  accountNumber: string | null;
}

const btn = "px-3 py-2 rounded-lg border border-border text-xs font-semibold hover:bg-muted cursor-pointer disabled:opacity-60";

export function PeoplePanel({ people, accounts, ownerName }: { people: PersonRow[]; accounts: MyAccount[]; ownerName: string }) {
  const [dialog, setDialog] = useState<{ kind: "qr" | "offset"; row: PersonRow } | null>(null);
  if (people.length === 0) {
    return <div className="empty-state py-12"><p className="empty-state-title">Không còn ai nợ nhau</p></div>;
  }
  return (
    <section className="card min-w-0" aria-label="Công nợ theo người">
      <ul className="divide-y divide-border">
        {people.map((p) => (
          <li key={p.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-52">
              <p className="truncate font-semibold">{p.person}</p>
              {p.owe > 0 && p.owed > 0 && (
                <p className="text-xs text-muted-foreground">Bạn nợ {formatCurrency(p.owe)}, họ nợ {formatCurrency(p.owed)}</p>
              )}
            </div>
            <p className="text-right text-sm">
              {p.net === 0 ? "Hai bên bằng nhau" : p.net > 0 ? "Còn nợ bạn" : "Bạn còn nợ"}
              {p.net !== 0 && (
                <strong className={cn("block tabular-nums", p.net > 0 ? "text-emerald-700" : "text-rose-700")}>{formatCurrency(Math.abs(p.net))}</strong>
              )}
            </p>
            <div className="flex gap-1.5">
              {p.owe > 0 && p.owed > 0 && (
                <button type="button" className={btn} onClick={() => setDialog({ kind: "offset", row: p })}>Cấn trừ</button>
              )}
              {p.net !== 0 && (
                <button type="button" className={cn(btn, "inline-flex items-center gap-1.5")} onClick={() => setDialog({ kind: "qr", row: p })}>
                  <QrIcon size={14} aria-hidden="true" /> Mã QR
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {dialog?.kind === "qr" && <QrDialog row={dialog.row} accounts={accounts} ownerName={ownerName} onClose={() => setDialog(null)} />}
      {dialog?.kind === "offset" && <OffsetDialog row={dialog.row} onClose={() => setDialog(null)} />}
    </section>
  );
}

function OffsetDialog({ row, onClose }: { row: PersonRow; onClose: () => void }) {
  const [pending, startTransition] = useTransition();
  const amount = Math.min(row.owe, row.owed);
  return (
    <ModalShell title={`Cấn trừ với ${row.person}`} onClose={onClose}>
      <p className="text-sm">
        Mỗi bên giảm {formatCurrency(amount)}. Sau đó {row.net === 0 ? "hai bên hết nợ nhau" : row.net > 0 ? `${row.person} còn nợ bạn ${formatCurrency(row.net)}` : `bạn còn nợ ${row.person} ${formatCurrency(-row.net)}`}. Số dư ví không đổi.
      </p>
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl border border-border text-sm font-semibold hover:bg-muted cursor-pointer">Hủy</button>
        <button type="button" disabled={pending} className="btn-primary px-4 py-2.5 text-sm disabled:opacity-60"
          onClick={() => startTransition(async () => {
            const res = await offsetWithPerson(row.person);
            if ("error" in res) toast.error(res.error);
            else {
              toast.success(res.message);
              onClose();
            }
          })}>
          {pending ? "Đang lưu..." : "Cấn trừ"}
        </button>
      </div>
    </ModalShell>
  );
}

function QrDialog({ row, accounts, ownerName, onClose }: { row: PersonRow; accounts: MyAccount[]; ownerName: string; onClose: () => void }) {
  const collecting = row.net > 0;
  const [pending, startTransition] = useTransition();
  const usable = accounts.filter((a) => a.accountNumber);
  const mine = usable.find((a) => guessBankBin(a.bankName ?? a.name)) ?? usable[0];
  const [bin, setBin] = useState(collecting ? guessBankBin(mine?.bankName ?? mine?.name) : row.bankBin);
  const [account, setAccount] = useState((collecting ? mine?.accountNumber : row.accountNumber) ?? "");
  const [amount, setAmount] = useState(Math.abs(row.net));
  const [memo, setMemo] = useState(`${collecting ? row.person : ownerName} tra no`);
  const payload = vietQrPayload({ bin, account, amount, memo });
  const changed = !collecting && (bin !== row.bankBin || account !== row.accountNumber);

  return (
    <ModalShell title={collecting ? `Mã QR gửi cho ${row.person}` : `Mã QR để trả ${row.person}`} onClose={onClose}
      subtitle={collecting ? "Người trả quét bằng app ngân hàng để chuyển tiền cho bạn" : "Quét bằng app ngân hàng của bạn để chuyển tiền"}>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <div className="space-y-3 min-w-0">
          {collecting && usable.length > 0 && (
            <div>
              <label className={labelClass} htmlFor="qr-wallet">Nhận vào</label>
              <select id="qr-wallet" className={fieldClass} defaultValue={mine?.id} onChange={(e) => {
                const a = usable.find((x) => x.id === e.target.value);
                setBin(guessBankBin(a?.bankName ?? a?.name));
                setAccount(a?.accountNumber ?? "");
              }}>
                {usable.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelClass} htmlFor="qr-bank">Ngân hàng nhận</label>
            <select id="qr-bank" value={bin} onChange={(e) => setBin(e.target.value)} className={fieldClass}>
              <option value="">Chọn ngân hàng</option>
              {BANKS.map((b) => <option key={b.bin} value={b.bin}>{b.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="qr-account">Số tài khoản</label>
            <input id="qr-account" value={account} onChange={(e) => setAccount(e.target.value)} inputMode="numeric" autoComplete="off" className={fieldClass} />
          </div>
          <div>
            <label className={labelClass} htmlFor="qr-amount">Số tiền (₫)</label>
            <SmartCurrencyInput id="qr-amount" value={amount || undefined} onChangeValue={setAmount} />
          </div>
          <div>
            <label className={labelClass} htmlFor="qr-memo">Nội dung</label>
            <input id="qr-memo" value={memo} maxLength={60} onChange={(e) => setMemo(e.target.value)} className={fieldClass} />
          </div>
        </div>
        <div className="flex flex-col items-center justify-center gap-2">
          {payload ? (
            <QrCode value={payload} label={`Mã VietQR chuyển ${formatCurrency(amount)}`} className="w-48 rounded-xl border border-border" />
          ) : (
            <p className="text-center text-sm text-muted-foreground">Chọn ngân hàng và nhập số tài khoản để tạo mã.</p>
          )}
        </div>
      </div>
      {changed && payload && (
        <button type="button" disabled={pending} className="px-4 py-2.5 rounded-xl border border-border text-sm font-semibold hover:bg-muted cursor-pointer disabled:opacity-60"
          onClick={() => startTransition(async () => {
            const res = await saveCounterpartyBank({ person: row.person, bankBin: bin, accountNumber: account });
            if ("error" in res) toast.error(res.error);
            else toast.success(res.message);
          })}>
          {pending ? "Đang lưu..." : `Lưu tài khoản của ${row.person}`}
        </button>
      )}
    </ModalShell>
  );
}
