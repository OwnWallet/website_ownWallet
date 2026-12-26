"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, CheckCheck, Inbox, Loader2, Send, Trash2, Webhook, X } from "lucide-react";
import {
  approveAllInboxAction,
  approveInboxAction,
  clearProcessedInboxAction,
  dismissInboxAction,
} from "@/actions/inbox";
import { formatCurrency } from "@/lib/utils";

export interface InboxRow {
  id: string;
  source: string;
  rawText: string;
  amount: number;
  type: "INCOME" | "EXPENSE";
  note: string;
  categoryId: string;
  walletId: string;
  status: string;
  recordedAt: string;
}

interface Props {
  initialPending: InboxRow[];
  initialProcessed: InboxRow[];
  categories: { id: string; name: string; type: string; icon: string | null }[];
  wallets: { id: string; name: string; type: string }[];
}

export function InboxClient({ initialPending, initialProcessed, categories, wallets }: Props) {
  const [pending, setPending] = useState<InboxRow[]>(initialPending);
  const [processed, setProcessed] = useState<InboxRow[]>(initialProcessed);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [approvingAll, setApprovingAll] = useState(false);
  const [clearing, setClearing] = useState(false);

  function updateRow(id: string, patch: Partial<InboxRow>) {
    setPending((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  async function handleApprove(row: InboxRow) {
    if (!row.categoryId) {
      toast.error("Vui lòng chọn danh mục trước khi duyệt.");
      return;
    }
    setBusyId(row.id);
    const res = await approveInboxAction(row.id, {
      amount: row.amount,
      type: row.type,
      note: row.note,
      categoryId: row.categoryId,
      walletId: row.walletId || null,
    });
    setBusyId(null);
    if ("error" in res && res.error) {
      toast.error(res.error);
      return;
    }
    setPending((prev) => prev.filter((r) => r.id !== row.id));
    setProcessed((prev) => [{ ...row, status: "DONE" }, ...prev]);
    toast.success("Đã duyệt và ghi vào Sổ giao dịch");
  }

  async function handleDismiss(row: InboxRow) {
    setBusyId(row.id);
    const res = await dismissInboxAction(row.id);
    setBusyId(null);
    if ("error" in res && res.error) {
      toast.error(res.error);
      return;
    }
    setPending((prev) => prev.filter((r) => r.id !== row.id));
    setProcessed((prev) => [{ ...row, status: "DISMISSED" }, ...prev]);
    toast.success("Đã bỏ qua mục này");
  }

  async function handleApproveAll() {
    setApprovingAll(true);
    const res = await approveAllInboxAction();
    setApprovingAll(false);
    if ("approved" in res) {
      toast.success(
        `Đã duyệt ${res.approved} giao dịch${res.skipped > 0 ? ` (bỏ qua ${res.skipped} mục chưa có danh mục)` : ""}`
      );
      setPending((prev) => prev.filter((r) => !r.categoryId));
    }
  }

  async function handleClearProcessed() {
    setClearing(true);
    const res = await clearProcessedInboxAction();
    setClearing(false);
    if ("removed" in res) {
      setProcessed([]);
      toast.success(`Đã dọn ${res.removed} mục đã xử lý`);
    }
  }

  return (
    <div className="space-y-8">
      {/* Hàng đợi chờ duyệt */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-foreground">
            Chờ duyệt ({pending.length})
          </h2>
          {pending.length > 1 && (
            <button
              type="button"
              disabled={approvingAll}
              onClick={handleApproveAll}
              className="btn-primary py-1.5 px-3.5 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {approvingAll ? <Loader2 size={13} className="animate-spin" /> : <CheckCheck size={14} />}
              Duyệt tất cả mục đủ thông tin
            </button>
          )}
        </div>

        {pending.length === 0 ? (
          <div className="card p-10 text-center space-y-3">
            <Inbox size={32} className="mx-auto text-muted-foreground opacity-50" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-foreground">Hộp thư đang trống</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Khi bạn kết nối <strong>Telegram Bot</strong> hoặc <strong>iOS Shortcuts / MacroDroid</strong> trong Cài đặt, tin nhắn ghi chi tiêu hoặc biến động số dư sẽ tự xuất hiện tại đây để bạn duyệt 1 chạm.
              </p>
            </div>
            <Link href="/settings" className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-1.5">
              Mở Cài đặt tích hợp
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            {pending.map((row) => {
              const isBusy = busyId === row.id;
              return (
                <div key={row.id} className="card p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-elevated border border-border font-semibold text-foreground">
                        {row.source === "TELEGRAM" ? <Send size={11} className="text-primary" /> : <Webhook size={11} className="text-primary" />}
                        {row.source === "TELEGRAM" ? "Telegram" : row.source === "OFFLINE" ? "Ghi lúc mất mạng" : "Webhook"}
                      </span>
                      <span className="text-muted-foreground">
                        {new Date(row.recordedAt).toLocaleString("vi-VN")}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground truncate max-w-md" title={row.rawText}>
                      Gốc: &ldquo;{row.rawText}&rdquo;
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                    <select
                      aria-label="Loại giao dịch"
                      value={row.type}
                      onChange={(e) => updateRow(row.id, { type: e.target.value as "INCOME" | "EXPENSE" })}
                      className="sm:col-span-2 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs font-semibold"
                    >
                      <option value="EXPENSE">Chi tiêu</option>
                      <option value="INCOME">Thu nhập</option>
                    </select>

                    <input
                      aria-label="Số tiền"
                      type="number"
                      min={1}
                      step="any"
                      value={row.amount}
                      onChange={(e) => updateRow(row.id, { amount: Number(e.target.value) || 0 })}
                      className="sm:col-span-2 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs font-bold tabular-nums"
                    />

                    <input
                      aria-label="Ghi chú"
                      type="text"
                      value={row.note}
                      onChange={(e) => updateRow(row.id, { note: e.target.value })}
                      className="sm:col-span-3 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs"
                    />

                    <select
                      aria-label="Danh mục"
                      value={row.categoryId}
                      onChange={(e) => updateRow(row.id, { categoryId: e.target.value })}
                      className="sm:col-span-2 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs"
                    >
                      <option value="">— Chọn danh mục —</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.icon ? `${c.icon} ` : ""}
                          {c.name}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Ví"
                      value={row.walletId}
                      onChange={(e) => updateRow(row.id, { walletId: e.target.value })}
                      className="sm:col-span-2 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs"
                    >
                      <option value="">Không gắn ví</option>
                      {wallets.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>

                    <div className="sm:col-span-1 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApprove(row)}
                        title="Duyệt và ghi vào Sổ giao dịch"
                        className="p-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                      >
                        {isBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDismiss(row)}
                        title="Bỏ qua"
                        className="p-2 rounded-lg bg-elevated hover:bg-rose-50 text-muted-foreground hover:text-rose-700 border border-border cursor-pointer disabled:opacity-50"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Lịch sử đã xử lý gần đây */}
      {processed.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-muted-foreground">Đã xử lý gần đây ({processed.length})</h2>
            <button
              type="button"
              disabled={clearing}
              onClick={handleClearProcessed}
              className="text-xs font-semibold text-muted-foreground hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
            >
              {clearing ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              Dọn lịch sử
            </button>
          </div>

          <div className="card divide-y divide-border">
            {processed.map((row) => (
              <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-foreground">{row.note || row.rawText}</span>
                  <span className="text-muted-foreground ml-2">
                    · {row.source} · {new Date(row.recordedAt).toLocaleDateString("vi-VN")}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className={`font-bold tabular-nums ${row.type === "INCOME" ? "text-emerald-700" : "text-rose-700"}`}>
                    {row.type === "INCOME" ? "+" : "−"}
                    {formatCurrency(row.amount)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      row.status === "DONE" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {row.status === "DONE" ? "Đã ghi sổ" : "Đã bỏ qua"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
