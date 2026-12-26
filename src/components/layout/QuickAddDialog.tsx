"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { createTemplate, deleteTemplate } from "@/actions/templates";
import { createTransaction, deleteTransaction } from "@/actions/transactions";
import { LabelInput } from "@/components/ui/label-input";
import type { CapturedTx } from "@/actions/capture";
import { getQuickAddData, type QuickAddData } from "@/actions/quick";
import { CaptureBar } from "@/components/layout/CaptureBar";
import { suggestCategory } from "@/actions/suggestions";
import { ModalFrame } from "@/components/ui/modal-frame";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { cn, formatCurrencyCompact } from "@/lib/utils";

type TxType = "EXPENSE" | "INCOME";

function localNow(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function QuickAddDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [data, setData] = useState<QuickAddData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [type, setType] = useState<TxType>("EXPENSE");
  const [amount, setAmount] = useState<number | string>("");
  const [note, setNote] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [walletId, setWalletId] = useState("");
  const [recordedAt, setRecordedAt] = useState(() => localNow());
  /** Các khoản đọc được từ cùng một câu nói / ảnh, đang chờ điền tiếp */
  const [queue, setQueue] = useState<CapturedTx[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  // Danh mục do hệ thống điền; người dùng tự chọn khác thì không ghi đè
  const autoCategory = useRef("");

  useEffect(() => {
    getQuickAddData()
      .then((d) => {
        setData(d);
        setWalletId((w) => w || (d.wallets.find((x) => x.isDefault) ?? d.wallets[0])?.id || "");
      })
      .catch(() => setLoadFailed(true));
  }, []);

  useEffect(() => {
    const text = note.trim();
    if (text.length < 3 || !data) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      suggestCategory(text, type)
        .then((res) => {
          if (cancelled || !res || !data.categories.some((c) => c.id === res.categoryId && c.type === type)) return;
          const suggested = res.categoryId;
          const previousAuto = autoCategory.current;
          autoCategory.current = suggested;
          setCategoryId((current) => (current && current !== previousAuto ? current : suggested));
        })
        .catch(() => {});
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [note, type, data]);

  function fill([first, ...rest]: CapturedTx[]) {
    setType(first.type);
    setAmount(first.amount);
    setNote(first.note);
    setLabels([]);
    setCategoryId(first.categoryId);
    autoCategory.current = "";
    setRecordedAt(localNow(first.recordedAt ? new Date(first.recordedAt) : undefined));
    setQueue(rest);
  }

  async function save(addAnother: boolean) {
    if (saving) return;
    if (!(Number(amount) > 0)) return void toast.warning("Nhập số tiền lớn hơn 0");
    if (!categoryId) return void toast.warning("Chọn danh mục");
    const when = new Date(recordedAt);
    if (Number.isNaN(when.getTime())) return void toast.warning("Chọn thời điểm giao dịch");

    const fd = new FormData();
    fd.set("amount", String(amount));
    fd.set("type", type);
    fd.set("categoryId", categoryId);
    if (walletId) fd.set("walletId", walletId);
    if (note.trim()) {
      fd.set("note", note.trim());
      fd.set("description", note.trim());
    }
    if (labels.length) fd.set("labels", JSON.stringify(labels));
    fd.set("syncToDebt", "false");
    fd.set("recordedAt", when.toISOString());

    setSaving(true);
    try {
      const res = await createTransaction(fd);
      if ("error" in res && res.error) {
        toast.error(typeof res.error === "string" ? res.error : String(Object.values(res.error).flat()[0]));
        return;
      }
      toast.success("Đã lưu giao dịch");
      router.refresh();
      if (queue.length > 0) return fill(queue);
      if (!addAnother) return onClose();
      setAmount("");
      setNote("");
      setCategoryId("");
      autoCategory.current = "";
      amountRef.current?.focus();
    } catch {
      toast.error("Không thể lưu giao dịch. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  /** Một chạm: ghi ngay theo mẫu, có nút hoàn tác */
  async function runTemplate(t: QuickAddData["templates"][number]) {
    if (saving) return;
    const fd = new FormData();
    fd.set("amount", String(t.amount));
    fd.set("type", t.type);
    fd.set("categoryId", t.categoryId);
    if (t.walletId) fd.set("walletId", t.walletId);
    fd.set("description", t.note || t.name);
    fd.set("syncToDebt", "false");
    fd.set("recordedAt", new Date().toISOString());
    setSaving(true);
    try {
      const res = await createTransaction(fd);
      if (!("id" in res) || !res.id) return void toast.error("Không ghi được theo mẫu này. Danh mục hoặc ví có thể đã đổi.");
      const id = res.id;
      toast.success(`Đã ghi "${t.name}"`, {
        duration: 10_000,
        action: {
          label: "Hoàn tác",
          onClick: () => {
            deleteTransaction(id)
              .then((r) => ("error" in r && r.error ? toast.error(String(r.error)) : toast.success("Đã bỏ giao dịch vừa ghi")))
              .catch(() => toast.error("Không thể hoàn tác"));
          },
        },
      });
      router.refresh();
      onClose();
    } catch {
      toast.error("Không thể lưu giao dịch. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  async function saveTemplate() {
    const res = await createTemplate({ name: note.trim(), type, amount: Number(amount), note: note.trim(), categoryId, walletId: walletId || null }).catch(
      () => ({ error: "Không thể lưu mẫu" })
    );
    if (res.error) return void toast.error(res.error);
    toast.success(`Đã lưu mẫu "${note.trim()}"`);
    getQuickAddData().then(setData).catch(() => {});
  }

  async function removeTemplate(id: string) {
    const res = await deleteTemplate(id).catch(() => ({ error: "Không thể xóa mẫu" }));
    if (res.error) return void toast.error(res.error);
    setData((d) => d && { ...d, templates: d.templates.filter((t) => t.id !== id) });
  }

  const categories = data?.categories.filter((c) => c.type === type) ?? [];
  return (
    <ModalFrame
      onClose={onClose}
      aria-labelledby="quick-add-title"
      className="max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl"
    >
      <div className="flex items-center justify-between gap-2 mb-4">
        <h2 id="quick-add-title" className="text-base font-bold text-foreground">Thêm giao dịch</h2>
        <button type="button" onClick={onClose} aria-label="Đóng" className="p-1.5 rounded-lg text-muted-foreground hover:bg-muted cursor-pointer">
          <X size={16} />
        </button>
      </div>
      {data && data.templates.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-4" aria-label="Mẫu">
          {data.templates.map((t) => (
            <span key={t.id} className="inline-flex items-center rounded-lg border border-border bg-muted/40 text-xs">
              <button type="button" disabled={saving} onClick={() => runTemplate(t)} className="pl-2.5 pr-1 py-1.5 font-semibold cursor-pointer disabled:opacity-60">
                {t.name} <span className="text-muted-foreground font-normal">{formatCurrencyCompact(t.amount)}</span>
              </button>
              <button type="button" aria-label={`Xóa mẫu ${t.name}`} onClick={() => removeTemplate(t.id)} className="px-1.5 py-1.5 text-muted-foreground hover:text-rose-600 cursor-pointer">
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <CaptureBar onCaptured={fill} />
      {queue.length > 0 && (
        <p role="status" className="mb-3 text-xs font-semibold text-muted-foreground">Còn {queue.length} khoản nữa, sẽ điền sau khi bạn lưu khoản này.</p>
      )}
      <form
        className="space-y-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          save(false);
        }}
      >
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Loại giao dịch">
          {(["EXPENSE", "INCOME"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => {
                setType(t);
                setCategoryId("");
              }}
              className={cn(
                "py-2 rounded-lg border text-sm font-semibold cursor-pointer transition-colors",
                type !== t
                  ? "border-border text-muted-foreground hover:bg-muted"
                  : t === "EXPENSE"
                  ? "border-rose-600 bg-rose-50 text-rose-700"
                  : "border-emerald-600 bg-emerald-50 text-emerald-700"
              )}
            >
              {t === "EXPENSE" ? "Chi tiêu" : "Thu nhập"}
            </button>
          ))}
        </div>
        <div>
          <label htmlFor="quick-amount" className="form-label">Số tiền</label>
          <SmartCurrencyInput id="quick-amount" ref={amountRef} value={amount} onChangeValue={setAmount} className="form-input" showQuickButtons autoFocus />
        </div>
        <div>
          <label htmlFor="quick-note" className="form-label">Ghi chú</label>
          <input
            id="quick-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder="VD: Ăn trưa, đổ xăng"
            className="form-input"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="quick-category" className="form-label">Danh mục</label>
            <select id="quick-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="form-input">
              <option value="">{data ? "-- Chọn --" : "Đang tải..."}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.icon} {c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="quick-wallet" className="form-label">Ví</label>
            <select id="quick-wallet" value={walletId} onChange={(e) => setWalletId(e.target.value)} className="form-input">
              <option value="">Không gắn ví</option>
              {data?.wallets.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="quick-date" className="form-label">Thời điểm</label>
          <input id="quick-date" type="datetime-local" value={recordedAt} onChange={(e) => setRecordedAt(e.target.value)} className="form-input" />
        </div>
        <div>
          <label htmlFor="quick-labels" className="form-label">Nhãn</label>
          <LabelInput id="quick-labels" value={labels} onChange={setLabels} suggestions={data?.labels ?? []} />
        </div>
        {note.trim() && Number(amount) > 0 && categoryId && (
          <button type="button" onClick={saveTemplate} className="text-xs font-semibold text-primary hover:underline cursor-pointer">
            Lưu thành mẫu bấm một chạm
          </button>
        )}
        {loadFailed && <p role="alert" className="text-xs text-rose-700">Không tải được danh mục và ví. Hãy đóng rồi mở lại.</p>}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Link href="/transactions/new" onClick={onClose} className="mr-auto text-xs font-semibold text-primary hover:underline">
            Form đầy đủ
          </Link>
          <button type="button" disabled={saving} onClick={() => save(true)} className="btn-secondary py-2 px-3 text-sm disabled:opacity-60">
            Lưu &amp; thêm tiếp
          </button>
          <button type="submit" disabled={saving} className="btn-primary py-2 px-4 text-sm disabled:opacity-60 inline-flex items-center gap-1.5">
            {saving && <Loader2 size={14} className="animate-spin" />}
            Lưu
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}
