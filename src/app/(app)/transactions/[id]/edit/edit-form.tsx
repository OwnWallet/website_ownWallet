"use client";


import { txInputStyle, txAmountInputStyle, txLabelStyle } from "../../form-styles";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Loader2, ArrowLeft, Calendar, HandCoins, Split, Tag } from "lucide-react";
import { toast } from "sonner";
import { txListUrl } from "@/lib/tx-list-url";
import { updateTransaction } from "@/actions/transactions";
import { TransactionSchema, type TransactionInput } from "@/schemas/transaction";
import { toDate } from "@/lib/utils";
import { EvidenceUpload } from "@/components/ui/evidence-upload";
import { LabelInput } from "@/components/ui/label-input";
import { SplitDialog } from "./split-dialog";
import { ForeignAmount } from "@/components/ui/foreign-amount";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { isForeign } from "@/lib/currency";
import { isDebtCategory } from "@/lib/debt-sync";
import { getCategoryTags, parseTransactionNote } from "@/lib/constants";
import { getWalletKind, WALLET_KIND_EMOJI } from "@/lib/credit-card";

interface Props {
  transaction: {
    id: string;
    amount: string | number | { toString: () => string };
    type: "INCOME" | "EXPENSE";
    categoryId: string;
    note?: string | null;
    description?: string | null;
    evidenceUrl?: string | null;
    recordedAt: any;
    goalId?: string | null;
    walletId?: string | null;
    originalAmount?: string | number | null;
    originalCurrency?: string | null;
  };
  categories: { id: string; name: string; type: string; color: string; icon: string | null }[];
  wallets?: { id: string; name: string; bankName?: string | null; isDefault?: boolean; currency?: string }[];
  goals?: { id: string; name: string }[];
  labels?: string[];
  labelNames?: string[];
}

export function EditTransactionForm({
  transaction,
  categories,
  wallets = [],
  goals = [],
  labels: initialLabels = [],
  labelNames = [],
}: Props) {
  const router = useRouter();
  const [labels, setLabels] = useState<string[]>(initialLabels);
  const [splitting, setSplitting] = useState(false);
  const [txType, setTxType] = useState<"EXPENSE" | "INCOME">(transaction.type);
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(transaction.evidenceUrl || null);
  const [isNavigating, setIsNavigating] = useState(false);

  const initialDate = toDate(transaction.recordedAt);
  const localInitial = new Date(initialDate.getTime() - initialDate.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);

  const initialCatObj = categories.find((c) => c.id === transaction.categoryId);
  const {
    tag: initialTag,
    description: initialCleanDesc,
    debtPerson: parsedDebtPerson,
  } = parseTransactionNote(
    transaction.note || transaction.description,
    initialCatObj?.name
  );

  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
    setValue,
  } = useForm<TransactionInput>({
    resolver: zodResolver(TransactionSchema) as any,
    defaultValues: {
      amount: Number(transaction.amount),
      type: transaction.type,
      categoryId: transaction.categoryId,
      tag: initialTag || undefined,
      walletId: transaction.walletId || "",
      debtPerson: parsedDebtPerson || undefined,
      description: initialCleanDesc || "",
      goalId: transaction.goalId || undefined,
      recordedAt: initialDate,
    },
  });

  const isLoading = isSubmitting || isNavigating;
  const currentAmount = useWatch({ control, name: "amount" });
  const walletId = useWatch({ control, name: "walletId" });
  const foreignWallet = wallets.find((w) => w.id === walletId && isForeign(w.currency));
  const savedOriginal = transaction.originalAmount != null && transaction.originalCurrency === foreignWallet?.currency ? Number(transaction.originalAmount) : 0;
  const [original, setOriginal] = useState(Number(transaction.originalAmount ?? 0));
  const selectedCatId = useWatch({ control, name: "categoryId" });
  const selectedCat = categories.find((c) => c.id === selectedCatId);
  const isDebt = isDebtCategory(selectedCat);

  const filteredCats = categories.filter((c) => {
    if (c.type === txType) return true;
    // Giao dịch mục tiêu, đầu tư dùng danh mục riêng: giữ lựa chọn hiện tại để vẫn lưu được
    if (c.id === transaction.categoryId && txType === transaction.type) return true;
    if (c.type === "DEBT") {
      const lower = c.name.toLowerCase();
      if (txType === "INCOME") {
        return !lower.includes("cho vay") && !lower.includes("cho mượn") && !lower.includes("nợ phải thu");
      } else {
        return !lower.includes("đi vay") && !lower.includes("nợ phải trả");
      }
    }
    return false;
  });

  const selectedTag = useWatch({ control, name: "tag" }) || "";
  const availableTags = selectedCat ? getCategoryTags(selectedCat.name) : [];

  const handleSelectTag = (tag: string) => {
    if (selectedTag.trim().toLowerCase() === tag.trim().toLowerCase()) {
      setValue("tag", "", { shouldValidate: true });
    } else {
      setValue("tag", tag, { shouldValidate: true });
    }
  };

  async function onSubmit(data: TransactionInput) {
    const formData = new FormData();
    formData.append("amount", String(data.amount));
    formData.append("type", data.type);
    if (data.walletId) formData.append("walletId", data.walletId);
    if (foreignWallet && original > 0) formData.append("originalAmount", String(original));
    formData.append("categoryId", data.categoryId);
    if (data.debtPerson) formData.append("debtPerson", data.debtPerson);
    if (data.tag) formData.append("tag", data.tag);
    if (data.description || data.note) {
      formData.append("note", (data.description || data.note)!);
      formData.append("description", (data.description || data.note)!);
    }
    formData.append("recordedAt", data.recordedAt.toISOString());
    if (data.goalId) formData.append("goalId", data.goalId);
    formData.append("evidenceUrl", evidenceUrl || "");
    formData.append("labels", JSON.stringify(labels));

    const result = await updateTransaction(transaction.id, formData);
    if (result?.success) {
      toast.success("Đã cập nhật giao dịch thành công");
      setIsNavigating(true);
      router.push(txListUrl());
    } else if ((result as any)?.error) {
      const errObj = (result as any).error;
      const msg =
        typeof errObj === "string"
          ? errObj
          : Object.values(errObj).flat()[0] || "Không thể cập nhật giao dịch";
      toast.error(String(msg));
    }
  }

  const inputStyle = txInputStyle;

  const labelStyle = txLabelStyle;

  return (
    <div style={{ maxWidth: "560px" }} className="animate-fade-in mx-auto">
      <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "24px" }}>
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Quay lại"
          title="Quay lại"
          style={{
            background: "none",
            border: "none",
            cursor: "pointer",
            color: "var(--foreground-muted)",
            padding: "10px",
            borderRadius: "8px",
          }}
        >
          <ArrowLeft size={20} />
        </button>
        <h1 style={{ fontSize: "20px", fontWeight: 700 }}>Chỉnh sửa giao dịch</h1>
        <button type="button" onClick={() => setSplitting(true)} className="btn-secondary ml-auto py-2 px-3 text-xs inline-flex items-center gap-1.5">
          <Split size={14} aria-hidden="true" /> Tách hóa đơn
        </button>
      </div>
      {splitting && (
        <SplitDialog
          transaction={{ id: transaction.id, amount: Number(transaction.amount), type: transaction.type, categoryId: transaction.categoryId, note: initialCleanDesc || "" }}
          categories={categories}
          onClose={() => setSplitting(false)}
          onDone={() => router.push(txListUrl())}
        />
      )}

      <form onSubmit={handleSubmit(onSubmit)}>
        <div
          className="p-4 sm:p-6"
          style={{
            backgroundColor: "var(--background-card)",
            border: "1px solid var(--border-strong)",
            borderRadius: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "18px",
          }}
        >
          {/* Type toggle */}
          <div>
            <label
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--foreground-muted)",
                marginBottom: "8px",
              }}
            >
              Loại giao dịch
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              {(["EXPENSE", "INCOME"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    setTxType(type);
                    setValue("type", type);
                    setValue("categoryId", "");
                  }}
                  style={{
                    padding: "10px",
                    borderRadius: "8px",
                    fontSize: "14px",
                    fontWeight: 600,
                    border: `2px solid ${
                      txType === type
                        ? type === "INCOME"
                          ? "var(--color-income)"
                          : "var(--color-expense)"
                        : "var(--border-strong)"
                    }`,
                    backgroundColor:
                      txType === type
                        ? type === "INCOME"
                          ? "rgba(34,197,94,0.12)"
                          : "rgba(239,68,68,0.12)"
                        : "transparent",
                    color:
                      txType === type
                        ? type === "INCOME"
                          ? "var(--color-income)"
                          : "var(--color-expense)"
                        : "var(--foreground-muted)",
                    cursor: "pointer",
                    transition: "all 0.15s",
                  }}
                >
                  {type === "INCOME" ? "💰 Thu nhập" : "💸 Chi tiêu"}
                </button>
              ))}
            </div>
          </div>

          {/* Amount */}
          <div>
            <label htmlFor="tx-edit-amount" style={labelStyle}>
              Số tiền (₫) *
            </label>
            <SmartCurrencyInput
              id="tx-edit-amount"
              value={currentAmount ?? ""}
              onChangeValue={(val) => setValue("amount", val, { shouldValidate: true })}
              placeholder="0"
              showQuickButtons
              showWordsPreview
              style={{
                ...txAmountInputStyle,
                fontSize: "22px",
                fontWeight: 700,
                borderColor: errors.amount ? "var(--color-danger)" : "var(--border-input)",
              }}
            />
            {errors.amount && (
              <p style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                {errors.amount.message}
              </p>
            )}
          </div>

          {/* Wallet (optional) */}
          {wallets.length > 0 && (
            <div>
              <label htmlFor="tx-edit-walletId" style={labelStyle}>
                Ví tiền
              </label>
              <select
                id="tx-edit-walletId"
                {...register("walletId")}
                style={{
                  ...inputStyle,
                  borderColor: errors.walletId ? "var(--color-danger)" : "var(--border-input)",
                }}
              >
                <option value="" style={{ color: "#64748b" }}>-- Không gắn ví (Tiền ngoài sổ) --</option>
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {WALLET_KIND_EMOJI[getWalletKind(w)]} {w.name}{getWalletKind(w) === "CREDIT" ? " (Thẻ tín dụng)" : ""}{w.isDefault ? " (Mặc định)" : ""}
                  </option>
                ))}
              </select>
              {foreignWallet && (
                <div className="mt-3">
                  <ForeignAmount key={foreignWallet.id} currency={foreignWallet.currency!} label="Số tiền"
                    initialOriginal={savedOriginal || undefined} initialVnd={savedOriginal ? Number(transaction.amount) : undefined}
                    onChange={(amount, vnd) => {
                      setOriginal(amount);
                      if (vnd > 0) setValue("amount", vnd, { shouldValidate: true });
                    }} />
                </div>
              )}
            </div>
          )}

          {/* Category */}
          <div>
            <label htmlFor="tx-edit-categoryId" style={labelStyle}>
              Danh mục *
            </label>
            <select
              id="tx-edit-categoryId"
              {...register("categoryId")}
              style={{
                ...inputStyle,
                color: selectedCatId ? "var(--foreground)" : "#64748b",
                fontWeight: selectedCatId ? 600 : 400,
                borderColor: errors.categoryId ? "var(--color-danger)" : "var(--border-input)",
              }}
            >
              <option value="" style={{ color: "#64748b" }}>-- Chọn danh mục --</option>
              {filteredCats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.icon} {c.name}
                </option>
              ))}
            </select>
            {errors.categoryId && (
              <p style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                {errors.categoryId.message}
              </p>
            )}
          </div>

          {/* Trường thông tin đối tác / người sở hữu khi chọn danh mục Vay / Cho vay */}
          {isDebt && (
            <div
              className="p-4 rounded-xl border space-y-3 animate-fade-in"
              style={{
                backgroundColor: "color-mix(in srgb, var(--color-debt, #f59e0b) 8%, var(--background-card))",
                borderColor: "color-mix(in srgb, var(--color-debt, #f59e0b) 30%, transparent)",
              }}
            >
              <div className="flex items-center gap-2 pb-2 border-b border-border/60">
                <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-600 flex items-center justify-center shrink-0">
                  <HandCoins size={16} />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-foreground">
                    Thông tin liên kết Sổ nợ
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Ghi nhận đối tác để quản lý và đối chiếu trong tab Sổ nợ
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="tx-edit-debtPerson" className="block text-xs font-semibold text-foreground mb-1">
                  Người sở hữu / Đối tác (Người vay hoặc cho vay) *
                </label>
                <input
                  id="tx-edit-debtPerson"
                  type="text"
                  {...register("debtPerson")}
                  required={isDebt}
                  placeholder="VD: Nguyễn Văn A, Anh Tuấn..."
                  style={{
                    ...inputStyle,
                    borderColor: errors.debtPerson ? "var(--color-danger)" : "var(--border-strong)",
                  }}
                />
                {errors.debtPerson && (
                  <p style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                    {errors.debtPerson.message}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Date/Time */}
          <div>
            <label htmlFor="tx-edit-recordedAt"
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--foreground-muted)",
                marginBottom: "6px",
              }}
            >
              <Calendar size={13} style={{ display: "inline", marginRight: "4px" }} />
              Thời điểm giao dịch *
            </label>
            <input
              id="tx-edit-recordedAt"
              type="datetime-local"
              required
              aria-invalid={errors.recordedAt ? true : undefined}
              aria-describedby={errors.recordedAt ? "tx-edit-recordedAt-error" : undefined}
              defaultValue={localInitial}
              onChange={(e) =>
                // Xóa trống → báo lỗi ngay thay vì bấm "Lưu" mà không có phản hồi
                setValue("recordedAt", (e.target.value ? new Date(e.target.value) : undefined) as any, {
                  shouldValidate: true,
                })
              }
              className="min-w-0 max-w-full"
              style={{ ...inputStyle }}
            />
            {errors.recordedAt && (
              <p id="tx-edit-recordedAt-error" role="alert" style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                {String(errors.recordedAt.message || "Vui lòng chọn thời điểm giao dịch")}
              </p>
            )}
          </div>

          {/* Tag chi tiết (Tách riêng khỏi Mô tả) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="tx-edit-tag"
                style={{
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "var(--foreground-muted)",
                }}
              >
                <Tag size={13} style={{ display: "inline", marginRight: "4px" }} />
                Tag chi tiết (Tùy chọn)
              </label>
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => setValue("tag", "")}
                  className="text-[11px] text-danger hover:underline cursor-pointer"
                >
                  ✕ Bỏ chọn tag
                </button>
              )}
            </div>

            {/* Quick Tag Chips */}
            {availableTags.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mb-2">
                {availableTags.map((tag) => {
                  const isSelected = selectedTag.trim().toLowerCase() === tag.trim().toLowerCase();
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleSelectTag(tag)}
                      className={`text-xs px-2.5 py-1 rounded-lg border font-medium cursor-pointer transition-all duration-150 flex items-center gap-1 ${
                        isSelected
                          ? "bg-primary text-white border-primary shadow-xs"
                          : "bg-card text-foreground hover:bg-muted/70 hover:border-slate-400 border-border"
                      }`}
                    >
                      <span>#{tag}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <input
              id="tx-edit-tag"
              {...register("tag")}
              placeholder="Chọn tag gợi ý ở trên hoặc tự nhập tag..."
              style={inputStyle}
            />
          </div>

          {/* Ghi chú / Mô tả (Độc lập 100%) */}
          <div>
            <label htmlFor="tx-edit-description"
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--foreground-muted)",
                marginBottom: "6px",
              }}
            >
              Ghi chú / Diễn giải thêm (Tùy chọn)
            </label>
            <input
              id="tx-edit-description"
              {...register("description")}
              placeholder="VD: Ăn trưa với đồng nghiệp, Bàn công việc..."
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="tx-edit-labels" style={labelStyle}>
              Nhãn (Tùy chọn)
            </label>
            <LabelInput id="tx-edit-labels" value={labels} onChange={setLabels} suggestions={labelNames} />
          </div>

          {/* Goal selection (optional) */}
          {goals.length > 0 && txType === "EXPENSE" && (
            <div>
              <label htmlFor="tx-edit-goalId"
                style={{
                  display: "block",
                  fontSize: "13px",
                  fontWeight: 500,
                  color: "var(--foreground-muted)",
                  marginBottom: "6px",
                }}
              >
                🎯 Đóng góp cho Mục tiêu (Tùy chọn)
              </label>
              <select
                id="tx-edit-goalId" {...register("goalId")} style={inputStyle}>
                <option value="">-- Không gắn mục tiêu --</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Evidence Photo */}
          <div>
            <label
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--foreground-muted)",
                marginBottom: "6px",
              }}
            >
              Ảnh bằng chứng / Hóa đơn (Tùy chọn)
            </label>
            <EvidenceUpload
              value={evidenceUrl}
              onChange={(url) => {
                setEvidenceUrl(url);
                setValue("evidenceUrl", url);
              }}
              disabled={isSubmitting}
            />
          </div>

          {/* Submit */}
          <button
            type="submit"
            disabled={isLoading}
            style={{
              padding: "12px",
              borderRadius: "8px",
              background: "linear-gradient(135deg, var(--brand), var(--brand-dark))",
              color: "white",
              fontSize: "14px",
              fontWeight: 600,
              border: "none",
              cursor: isLoading ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              opacity: isLoading ? 0.7 : 1,
              transition: "opacity 0.15s",
            }}
          >
            {isLoading && <Loader2 size={16} className="animate-spin" />}
            {isLoading ? (isNavigating ? "Đang chuyển trang..." : "Đang lưu thay đổi...") : "Cập nhật giao dịch"}
          </button>
        </div>
      </form>
    </div>
  );
}
