"use client";


import { DialogA11y } from "@/components/ui/dialog-a11y";
import { useState, useEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { createDebt, recordPayment, mergeDebt } from "@/actions/debts";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { formatCurrency } from "@/lib/utils";
import { toast } from "sonner";
import { encodeDebtMetadata, parseDebtMetadata, calculateDebtAmortization } from "@/lib/debt-schedule";

const emptySubscribe = () => () => {};
/** Ngày hôm nay (giờ địa phương) dạng YYYY-MM-DD cho input type="date" */
function getTodayISO() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function useMounted() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

export function DebtActions({
  debtId,
  debt,
  mode = "add",
  wallets = [],
  existingDebts = [],
}: {
  debtId?: string;
  debt?: any;
  inline?: boolean;
  mode?: "add" | "record";
  wallets?: {
    id: string;
    name: string;
    balance: string | number | { toString: () => string };
    currentBalance?: number;
  }[];
  existingDebts?: any[];
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [todayISO] = useState(getTodayISO);
  const [hasDueDate, setHasDueDate] = useState(false);
  const [paidAmountVal, setPaidAmountVal] = useState<number>(0);
  const [addAmountVal, setAddAmountVal] = useState<number>(0);

  // Cấu hình Lãi suất & Trả góp theo tháng
  const [hasInterest, setHasInterest] = useState(false);
  const [interestRate, setInterestRate] = useState<number>(12);
  const [rateType, setRateType] = useState<"year" | "month">("year");
  const [interestMethod, setInterestMethod] = useState<"annuity" | "linear">("annuity");
  const [isMonthly, setIsMonthly] = useState(false);
  const [termMonths, setTermMonths] = useState<number>(12);

  const { monthlyPayment: calculatedMonthlyPayment, totalInterest: calculatedTotalInterest } =
    calculateDebtAmortization(
      addAmountVal,
      hasInterest ? interestRate : 0,
      rateType,
      termMonths,
      interestMethod
    );

  const mounted = useMounted();
  const [mergeTargetDebtId, setMergeTargetDebtId] = useState<string>("");
  const [mergeWalletId, setMergeWalletId] = useState<string>("");
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    match: any;
    matches?: any[];
    fd: FormData;
    newAmount: number;
    person: string;
    direction: "OWE" | "OWED";
  } | null>(null);

  const isModalOpen = Boolean(duplicatePrompt || (mode === "record" && isOpen));

  useEffect(() => {
    if (!isModalOpen) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isModalOpen]);

  const isBusy = loading;

  if (mode === "record") {
    const debtAmount = Number(debt?.amount || 0);
    const debtPaid = Number(debt?.paidAmount || 0);
    const debtRemain = Math.max(0, debtAmount - debtPaid);
    const isOwe = debt?.direction === "OWE";

    return (
      <>
        <button
          type="button"
          onClick={() => {
            setPaidAmountVal(0);
            setIsOpen(true);
          }}
          className="text-xs px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer shadow-2xs hover:shadow-xs flex items-center gap-1.5 active:scale-95"
          style={{
            backgroundColor: "var(--bg-elevated)",
            border: "1px solid var(--border-strong)",
            color: "var(--fg)",
          }}
        >
          <span>💳</span>
          <span>Ghi nhận trả</span>
        </button>

        {mounted && isOpen && typeof document !== "undefined" && createPortal(
          <DialogA11y onClose={() => setIsOpen(false)}>
<div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-backdrop-in">
        <div
          className="bg-card border border-border shadow-2xl rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 animate-scale-in max-h-[90dvh] overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-payment-title"
        >
          {/* Header */}
          <div className="flex justify-between items-start gap-2 border-b border-border pb-3">
            <div className="min-w-0">
              <h3 id="record-payment-title" className="font-bold text-base sm:text-lg text-foreground flex flex-wrap items-center gap-x-2">
                <span>{isOwe ? "📤 Trả nợ cho" : "📩 Thu nợ từ"}</span>
                <span className="text-primary break-words min-w-0">{debt?.person || "đối tác"}</span>
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isOwe
                  ? "Ghi nhận khoản tiền bạn đã thanh toán cho chủ nợ"
                  : "Ghi nhận khoản tiền người vay đã thanh toán cho bạn"}
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setIsOpen(false)}
              className="shrink-0 text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Đóng"
            >
              ✕
            </button>
          </div>

          {/* Debt Summary Box */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-border text-xs space-y-2">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tổng số nợ:</span>
              <span className="font-bold text-foreground">{formatCurrency(debtAmount)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Đã thanh toán trước đó:</span>
              <span className="text-emerald-600 font-semibold">{formatCurrency(debtPaid)}</span>
            </div>
            <div className="flex justify-between border-t border-border pt-1.5">
              <span className="text-muted-foreground font-medium">Số tiền còn lại:</span>
              <span className="text-rose-600 font-bold text-sm">
                {formatCurrency(debtRemain)}
              </span>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (isBusy) return;

              const fd = new FormData(e.currentTarget);
              const amount = Number(fd.get("paidAmount") || paidAmountVal || 0);

              if (!amount || amount <= 0) {
                toast.warning("Vui lòng nhập số tiền thanh toán hợp lệ lớn hơn 0");
                return;
              }

              setLoading(true);
              try {
                const res: any = await recordPayment(debtId!, fd);
                if (res?.error) {
                  const msg = typeof res.error === "string" ? res.error : "Không thể ghi nhận thanh toán";
                  toast.error(msg);
                } else {
                  if (res.isCompleted) {
                    toast.success(
                      isOwe
                        ? `🎉 Hoàn tất khoản nợ! Bạn đã thanh toán đủ ${formatCurrency(amount)} cho ${res.person || debt?.person}.`
                        : `🎉 Hoàn tất thu nợ! ${res.person || debt?.person} đã thanh toán đủ ${formatCurrency(amount)} cho bạn.`,
                      { duration: 4500 }
                    );
                  } else {
                    toast.success(
                      isOwe
                        ? `Đã ghi nhận trả ${formatCurrency(amount)} cho ${res.person || debt?.person}. Còn lại: ${formatCurrency(res.remainAmount)}`
                        : `Đã ghi nhận thu nợ ${formatCurrency(amount)} từ ${res.person || debt?.person}. Còn lại: ${formatCurrency(res.remainAmount)}`,
                      { duration: 3500 }
                    );
                  }
                  setIsOpen(false);
                }
              } catch (err: any) {
                console.error(err);
                toast.error(err?.message || "Đã có lỗi xảy ra khi ghi nhận thanh toán");
              } finally {
                setLoading(false);
              }
            }}
            className="space-y-4"
          >
            {/* Input số tiền */}
            <div>
              <div className="flex flex-wrap justify-between items-center gap-x-2 gap-y-1 mb-1.5">
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Số tiền thanh toán (₫)
                </label>
                {debtRemain > 0 && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setPaidAmountVal(debtRemain)}
                    className="text-[11px] font-semibold text-primary hover:underline cursor-pointer transition-colors"
                  >
                    ⚡ Trả hết ({formatCurrency(debtRemain)})
                  </button>
                )}
              </div>
              <SmartCurrencyInput
                name="paidAmount"
                value={paidAmountVal > 0 ? paidAmountVal : undefined}
                onChangeValue={(val) => setPaidAmountVal(val)}
                placeholder="VD: 500,000"
                required
                min={1000}
                disabled={isBusy}
                showQuickButtons={true}
                showWordsPreview={true}
              />
            </div>

            {/* Chọn ví */}
            {wallets.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                  Tài khoản / Ví nguồn tiền
                </label>
                <select
                  name="walletId"
                  disabled={isBusy}
                  className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
                >
                  <option value="">-- Không hạch toán qua ví --</option>
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatCurrency(Number(w.currentBalance ?? w.balance))})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Ngày thanh toán thực tế */}
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Ngày thanh toán
              </label>
              <input
                type="date"
                name="recordedAt"
                defaultValue={todayISO}
                max={todayISO}
                disabled={isBusy}
                className="w-full sm:w-64 bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            {/* Ghi chú thanh toán */}
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Mô tả / Ghi chú thanh toán (Tùy chọn)
              </label>
              <input
                type="text"
                name="note"
                disabled={isBusy}
                placeholder={
                  isOwe
                    ? "VD: Chuyển khoản đợt 1 qua Techcombank, trả tiền mặt cà phê..."
                    : "VD: Người vay chuyển khoản Momo, trả đợt tháng 10..."
                }
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            {/* Nút hành động */}
            <div className="flex justify-end gap-2.5 pt-2 border-t border-border">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setIsOpen(false)}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="px-5 py-2.5 rounded-xl font-bold text-xs text-white cursor-pointer shadow-sm transition-all"
                style={{
                  backgroundColor: "var(--primary)",
                  opacity: isBusy ? 0.7 : 1,
                  pointerEvents: isBusy ? "none" : "auto",
                }}
              >
                {isBusy ? "Đang lưu..." : isOwe ? "Xác nhận trả nợ" : "Xác nhận thu nợ"}
              </button>
            </div>
          </form>
        </div>
      </div>
</DialogA11y>,
      document.body
    )}
    </>
    );
  }

  // mode === "add"
  return (
    <div className="mt-8">
      {!isOpen ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => setIsOpen(true)}
            className="px-4 py-2.5 rounded-xl font-semibold transition-colors cursor-pointer shadow-sm hover:opacity-95"
            style={{ backgroundColor: "var(--primary)", color: "var(--primary-foreground)" }}
          >
            + Thêm khoản nợ mới
          </button>
        </div>
      ) : (
        <div
          className="card bg-card border border-border shadow-md rounded-2xl p-5 sm:p-6 animate-fade-in"
        >
          <div className="flex justify-between items-center gap-2 mb-5 pb-3 border-b border-border">
            <h3 className="font-bold text-lg text-foreground min-w-0">Thêm khoản nợ mới</h3>
            <button
              disabled={isBusy}
              onClick={() => setIsOpen(false)}
              className="shrink-0 text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
            >
              ✕
            </button>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (isBusy) return;

              const fd = new FormData(e.currentTarget);
              if (!hasDueDate) {
                fd.delete("dueDate");
              }

              const person = fd.get("person")?.toString()?.trim() || "";
              const direction = (fd.get("direction")?.toString() || "OWE") as "OWE" | "OWED";
              const amount = Number(fd.get("amount") || addAmountVal || 0);

              if (!person) {
                toast.warning("Vui lòng nhập tên người / đối tác");
                return;
              }

              if (!amount || amount <= 0) {
                toast.warning("Vui lòng nhập số tiền hợp lệ lớn hơn 0");
                return;
              }

              // Đóng gói cấu hình lãi suất và kỳ hạn vào note
              const rawNote = fd.get("note")?.toString()?.trim() || "";
              const encodedNote = encodeDebtMetadata(rawNote, {
                hasInterest,
                rate: hasInterest ? interestRate : 0,
                rateType,
                isMonthly,
                months: isMonthly ? termMonths : undefined,
                method: interestMethod,
                startDate: hasDueDate ? (fd.get("dueDate")?.toString() || undefined) : undefined,
              });
              fd.set("note", encodedNote);

              // Kiểm tra xem đã có khoản nợ/vay cùng tên và cùng chiều chưa
              const matches = existingDebts.filter(
                (d) =>
                  d.person?.trim().toLowerCase() === person.toLowerCase() &&
                  d.direction === direction &&
                  d.status !== "PAID"
              );

              if (matches.length > 0) {
                // Hiển thị modal hỏi người dùng có muốn gộp nợ không
                setMergeTargetDebtId(matches[0].id);
                setMergeWalletId("");
                setDuplicatePrompt({
                  match: matches[0],
                  matches,
                  fd,
                  newAmount: amount,
                  person,
                  direction,
                });
                return;
              }

              setLoading(true);
              try {
                const res: any = await createDebt(fd);
                if (res?.error) {
                  const msg = typeof res.error === "string" ? res.error : Object.values(res.error).flat()[0];
                  toast.error(String(msg || "Không thể tạo khoản nợ. Vui lòng kiểm tra lại thông tin."));
                } else {
                  toast.success(`Đã thêm khoản nợ với ${person} thành công!`);
                  setIsOpen(false);
                }
              } catch (err) {
                console.error(err);
                toast.error("Đã có lỗi xảy ra khi lưu khoản nợ");
              } finally {
                setLoading(false);
              }
            }}
            className="grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Loại khoản nợ
              </label>
              <select
                name="direction"
                required
                disabled={isBusy}
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              >
                <option value="OWE">Tôi đi vay (Nợ phải trả)</option>
                <option value="OWED">Cho vay (Nợ phải thu)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Mức độ ưu tiên
              </label>
              <select
                name="priority"
                defaultValue="NORMAL"
                disabled={isBusy}
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              >
                <option value="HIGH">🔴 Cao (Cần xử lý sớm)</option>
                <option value="NORMAL">🟡 Bình thường</option>
                <option value="LOW">🟢 Thấp (Chưa gấp)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Tên người / Đối tác
              </label>
              <input
                type="text"
                name="person"
                required
                disabled={isBusy}
                placeholder="VD: Nguyễn Văn A"
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Số tiền (₫)
              </label>
              <SmartCurrencyInput
                name="amount"
                required
                min={1000}
                disabled={isBusy}
                placeholder="VD: 1,000,000"
                showQuickButtons={true}
                onChangeValue={(val) => setAddAmountVal(val)}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Ngày phát sinh
              </label>
              <input
                type="date"
                name="occurredAt"
                defaultValue={todayISO}
                max={todayISO}
                disabled={isBusy}
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            {/* Có thời hạn hay không */}
            <div className="md:col-span-2 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/80 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-sm font-semibold text-foreground block">
                    Thời hạn trả nợ
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Khoản nợ này có ngày đáo hạn cụ thể hay không?
                  </span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={hasDueDate}
                    disabled={isBusy}
                    onChange={(e) => setHasDueDate(e.target.checked)}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-500"></div>
                </label>
              </div>

              {hasDueDate && (
                <div className="pt-2 animate-fade-in">
                  <label className="block text-xs font-medium text-muted-foreground mb-1">
                    Ngày đến hạn
                  </label>
                  <input
                    type="date"
                    name="dueDate"
                    required={hasDueDate}
                    disabled={isBusy}
                    className="w-full sm:w-64 bg-background rounded-xl px-3.5 py-2 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500"
                  />
                </div>
              )}
            </div>

            {/* Cấu hình Lãi suất & Trả góp theo tháng */}
            <div className="md:col-span-2 p-3.5 rounded-xl bg-orange-50/50 dark:bg-orange-950/20 border border-orange-200/80 space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                    <span>🧮</span>
                    <span>Tính lãi suất & Lịch trả theo từng tháng</span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Áp dụng tính tiền lãi và lập lịch trả nợ/thu nợ định kỳ
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-orange-200/50">
                {/* Switch Lãi suất */}
                <div className="p-3 bg-card border border-border rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground">Có tính lãi suất?</span>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={hasInterest}
                        disabled={isBusy}
                        onChange={(e) => setHasInterest(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-500"></div>
                    </label>
                  </div>

                  {hasInterest && (
                    <div className="space-y-2 pt-1 animate-fade-in">
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          max="100"
                          value={interestRate}
                          onChange={(e) => setInterestRate(Number(e.target.value) || 0)}
                          placeholder="12"
                          className="w-24 bg-background rounded-lg px-2.5 py-1.5 text-sm border border-slate-200 focus:border-orange-500 focus:outline-none"
                        />
                        <select
                          value={rateType}
                          onChange={(e) => setRateType(e.target.value as any)}
                          className="bg-background rounded-lg px-2.5 py-1.5 text-xs border border-slate-200 focus:border-orange-500 focus:outline-none"
                        >
                          <option value="year">%/năm</option>
                          <option value="month">%/tháng</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] text-muted-foreground mb-1">Phương thức tính:</label>
                        <select
                          value={interestMethod}
                          onChange={(e) => setInterestMethod(e.target.value as any)}
                          className="w-full bg-background rounded-lg px-2.5 py-1.5 text-xs border border-slate-200 focus:border-orange-500 focus:outline-none"
                        >
                          <option value="annuity">Trả góp đều hàng tháng (Annuity)</option>
                          <option value="linear">Dư nợ giảm dần (Linear)</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* Switch Trả theo từng tháng */}
                <div className="p-3 bg-card border border-border rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-foreground">Trả theo từng tháng?</span>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={isMonthly}
                        disabled={isBusy}
                        onChange={(e) => setIsMonthly(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-500"></div>
                    </label>
                  </div>

                  {isMonthly && (
                    <div className="space-y-2 pt-1 animate-fade-in">
                      <div>
                        <label className="block text-[11px] text-muted-foreground mb-1">Kỳ hạn (Số tháng):</label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="1"
                            max="360"
                            value={termMonths}
                            onChange={(e) => setTermMonths(Math.max(1, Number(e.target.value) || 12))}
                            className="w-24 bg-background rounded-lg px-2.5 py-1.5 text-sm border border-slate-200 focus:border-orange-500 focus:outline-none"
                          />
                          <span className="text-xs text-muted-foreground">tháng</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Dự toán nhanh nếu có bật */}
              {(hasInterest || isMonthly) && addAmountVal > 0 && (
                <div className="p-2.5 rounded-lg bg-orange-100/70 dark:bg-orange-900/30 text-xs text-orange-950 dark:text-orange-200 flex flex-wrap items-center justify-between gap-2 animate-fade-in">
                  <span>
                    💡 Dự kiến trả: <strong>{formatCurrency(calculatedMonthlyPayment)}</strong> /tháng
                  </span>
                  {hasInterest && (
                    <span>
                      Tổng lãi dự kiến: <strong>{formatCurrency(calculatedTotalInterest)}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
                Mô tả / Ghi chú mục đích (Tùy chọn)
              </label>
              <input
                type="text"
                name="note"
                disabled={isBusy}
                placeholder="VD: Vay mua xe, mượn tiền kinh doanh, cho bạn bè vay..."
                className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-orange-500"
              />
            </div>

            <div className="md:col-span-2 flex justify-end gap-3 mt-3 pt-3 border-t border-border">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setIsOpen(false)}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isBusy}
                className="px-6 py-2.5 rounded-xl font-bold text-sm cursor-pointer shadow-sm transition-all"
                style={{
                  backgroundColor: "var(--primary)",
                  color: "var(--primary-foreground)",
                  opacity: isBusy ? 0.6 : 1,
                  pointerEvents: isBusy ? "none" : "auto",
                }}
              >
                {isBusy ? "Đang lưu..." : "Lưu khoản nợ"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Dialog hỏi gộp nợ khi phát hiện trùng tên - Render qua Portal ra document.body */}
      {mounted && duplicatePrompt && typeof document !== "undefined" && createPortal(
        <DialogA11y onClose={() => setDuplicatePrompt(null)}>
<div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-backdrop-in">
          <div className="bg-card border border-border shadow-2xl rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 animate-scale-in max-h-[90dvh] overflow-y-auto">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0 text-xl font-bold">
                ⚠️
              </div>
              <div className="min-w-0">
                <h4 className="font-bold text-base text-foreground break-words">
                  Phát hiện nợ trùng với &quot;{duplicatePrompt.person}&quot;
                </h4>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Bạn đã có khoản {duplicatePrompt.direction === "OWE" ? "nợ phải trả" : "cho vay"} với người này từ trước.
                </p>
              </div>
            </div>

            {/* Lựa chọn khoản nợ đích nếu có nhiều hơn 1 khoản nợ */}
            {duplicatePrompt.matches && duplicatePrompt.matches.length > 1 && (
              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                  Chọn khoản nợ đích để gộp vào
                </label>
                <select
                  value={mergeTargetDebtId}
                  onChange={(e) => setMergeTargetDebtId(e.target.value)}
                  className="w-full bg-background rounded-xl px-3 py-2 text-foreground font-medium text-xs border border-border focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  {duplicatePrompt.matches.map((m: any, idx: number) => (
                    <option key={m.id} value={m.id}>
                      Khoản #{idx + 1}: {formatCurrency(Number(m.amount))} (Còn {formatCurrency(Number(m.amount) - Number(m.paidAmount))}) {m.note ? `- ${m.note.slice(0, 25)}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Thông tin số dư khoản nợ đang chọn */}
            {(() => {
              const currentMatch =
                (duplicatePrompt.matches || []).find((d: any) => d.id === mergeTargetDebtId) ||
                duplicatePrompt.match;
              const curAmt = Number(currentMatch.amount);
              const curPaid = Number(currentMatch.paidAmount);
              const curRemain = Math.max(0, curAmt - curPaid);
              const afterAmt = curAmt + duplicatePrompt.newAmount;

              return (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-border text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Khoản nợ hiện có:</span>
                    <span className="font-bold text-foreground">{formatCurrency(curAmt)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Đã thanh toán:</span>
                    <span className="text-emerald-600">{formatCurrency(curPaid)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-1 font-semibold">
                    <span className="text-muted-foreground">Còn lại chưa thanh toán:</span>
                    <span className="text-rose-600 font-bold">{formatCurrency(curRemain)}</span>
                  </div>
                  <div className="flex justify-between border-t border-dashed border-border pt-1">
                    <span className="text-muted-foreground">Khoản mới muốn gộp thêm:</span>
                    <span className="font-bold text-primary">+{formatCurrency(duplicatePrompt.newAmount)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-1.5 font-bold">
                    <span className="text-foreground">Tổng nợ sau gộp:</span>
                    <span className="text-primary text-sm">{formatCurrency(afterAmt)}</span>
                  </div>
                </div>
              );
            })()}

            {/* Lựa chọn Tài khoản / Ví nguồn tiền hạch toán */}
            {wallets.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                  Tài khoản / Ví thanh toán hạch toán
                </label>
                <select
                  value={mergeWalletId}
                  onChange={(e) => setMergeWalletId(e.target.value)}
                  className="w-full bg-background rounded-xl px-3 py-2 text-foreground font-medium text-xs border border-border focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  <option value="">-- Không hạch toán qua ví --</option>
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatCurrency(Number(w.currentBalance ?? w.balance))})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-muted-foreground mt-1">
                  {duplicatePrompt.direction === "OWE"
                    ? "💡 Đi vay thêm: Tiền sẽ được cộng vào ví bạn chọn."
                    : "💡 Cho vay thêm: Tiền sẽ được trừ khỏi ví bạn chọn."}
                </p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  try {
                    const note = parseDebtMetadata(duplicatePrompt.fd.get("note")?.toString()).cleanNote;
                    const targetId = mergeTargetDebtId || duplicatePrompt.match.id;
                    const res: any = await mergeDebt(
                      targetId,
                      duplicatePrompt.newAmount,
                      note || undefined,
                      mergeWalletId || undefined,
                      duplicatePrompt.fd.get("occurredAt")?.toString() || undefined
                    );
                    if (res?.error) {
                      toast.error(res.error);
                    } else {
                      toast.success(
                        `Đã gộp ${formatCurrency(duplicatePrompt.newAmount)} vào khoản nợ với ${duplicatePrompt.person}! Tổng nợ mới: ${formatCurrency(res.newAmount)}`
                      );
                      setDuplicatePrompt(null);
                      setIsOpen(false);
                    }
                  } catch (err: any) {
                    toast.error(err?.message || "Lỗi khi gộp nợ");
                  } finally {
                    setLoading(false);
                  }
                }}
                className="btn-primary py-2.5 px-4 text-xs font-bold rounded-xl flex-1 text-center cursor-pointer shadow-sm"
              >
                {loading ? "Đang gộp..." : "Gộp vào nợ cũ"}
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  setLoading(true);
                  try {
                    const res: any = await createDebt(duplicatePrompt.fd);
                    if (res?.error) {
                      toast.error("Không thể tạo khoản nợ");
                    } else {
                      toast.success(`Đã tạo khoản nợ riêng biệt với ${duplicatePrompt.person}`);
                      setDuplicatePrompt(null);
                      setIsOpen(false);
                    }
                  } catch (err: any) {
                    toast.error(err?.message || "Lỗi khi tạo nợ");
                  } finally {
                    setLoading(false);
                  }
                }}
                className="bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-foreground py-2.5 px-3 text-xs font-semibold rounded-xl flex-1 text-center transition-colors cursor-pointer border border-border"
              >
                Tạo nợ riêng
              </button>

              <button
                type="button"
                disabled={loading}
                onClick={() => setDuplicatePrompt(null)}
                className="py-2.5 px-3 text-xs text-muted-foreground hover:text-foreground text-center cursor-pointer rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Hủy
              </button>
            </div>
          </div>
        </div>
</DialogA11y>,
        document.body
      )}
    </div>
  );
}
