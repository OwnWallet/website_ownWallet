"use client";


import { txInputStyle, txAmountInputStyle, txLabelStyle } from "../form-styles";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { Loader2, ArrowLeft, Calendar, HandCoins, Tag } from "lucide-react";
import { toast } from "sonner";
import { txListUrl } from "@/lib/tx-list-url";
import { createTransaction } from "@/actions/transactions";
import { suggestCategory, type CategorySuggestion } from "@/actions/suggestions";
import { TransactionSchema, type TransactionInput } from "@/schemas/transaction";
import { EvidenceUpload } from "@/components/ui/evidence-upload";
import { LabelInput } from "@/components/ui/label-input";
import { ForeignAmount } from "@/components/ui/foreign-amount";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { isForeign } from "@/lib/currency";
import { isDebtCategory, analyzeDebtTransaction } from "@/lib/debt-sync";
import { getCategoryTags } from "@/lib/constants";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getWalletKind, WALLET_KIND_EMOJI } from "@/lib/credit-card";

export interface OpenDebtOption {
  id: string;
  person: string;
  amount: number;
  paidAmount: number;
  direction: "OWE" | "OWED";
  createdAt: string;
}

interface Props {
  categories: { id: string; name: string; type: string; color: string; icon: string | null }[];
  wallets?: { id: string; name: string; bankName?: string | null; isDefault?: boolean; currency?: string }[];
  openDebts?: OpenDebtOption[];
  labelNames?: string[];
}

export function NewTransactionForm({ categories, wallets = [], openDebts = [], labelNames = [] }: Props) {
  const router = useRouter();
  const [labels, setLabels] = useState<string[]>([]);
  const [txType, setTxType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [evidenceUrl, setEvidenceUrl] = useState<string | null>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  // Gộp nợ là tùy chọn: mặc định tạo khoản nợ mới
  const [debtMode, setDebtMode] = useState<"NEW" | "MERGE">("NEW");
  const [targetDebtId, setTargetDebtId] = useState<string>("");

  const defaultWallet = wallets.find((w) => w.isDefault) || wallets[0];

  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting },
    setValue,
    getValues,
  } = useForm<TransactionInput>({
    resolver: zodResolver(TransactionSchema) as any,
    defaultValues: {
      type: "EXPENSE",
      walletId: defaultWallet?.id || "",
      recordedAt: new Date(),
    },
  });

  const isLoading = isSubmitting || isNavigating;
  const currentAmount = useWatch({ control, name: "amount" });
  const walletId = useWatch({ control, name: "walletId" });
  const foreignWallet = wallets.find((w) => w.id === walletId && isForeign(w.currency));
  const [original, setOriginal] = useState(0);
  const selectedCatId = useWatch({ control, name: "categoryId" });
  const selectedCat = categories.find((c) => c.id === selectedCatId);
  const isDebt = isDebtCategory(selectedCat);
  const debtPersonVal = (useWatch({ control, name: "debtPerson" }) || "").trim();
  const syncToDebtVal = useWatch({ control, name: "syncToDebt" });
  const descriptionVal = useWatch({ control, name: "description" });

  const debtAnalysis = isDebt ? analyzeDebtTransaction(selectedCat, txType, descriptionVal || "") : null;

  // ── Tự gợi ý danh mục từ ghi chú (quy tắc đã dạy → lịch sử → từ khóa), không dùng AI ──
  const [catSuggestion, setCatSuggestion] = useState<CategorySuggestion | null>(null);
  // Danh mục do hệ thống tự chọn — người dùng tự chọn khác thì không ghi đè nữa
  const autoCatIdRef = useRef<string>("");
  useEffect(() => {
    const text = (descriptionVal || "").trim();
    if (text.length < 3) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await suggestCategory(text, txType);
        if (cancelled || !res) return;
        if (!categories.some((c) => c.id === res.categoryId && c.type === txType)) return;
        const current = getValues("categoryId");
        if (current && current !== autoCatIdRef.current) return; // người dùng đã tự chọn
        autoCatIdRef.current = res.categoryId;
        setValue("categoryId", res.categoryId, { shouldValidate: true });
        setCatSuggestion(res);
      } catch {
        // Gợi ý là tính năng phụ — lỗi thì bỏ qua
      }
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [descriptionVal, txType, categories, setValue, getValues]);
  // Khoản nợ chưa tất toán cùng chiều; ưu tiên người trùng tên lên đầu
  const candidateDebts = debtAnalysis
    ? openDebts
        .filter((d) => d.direction === debtAnalysis.direction)
        .sort((a, b) => {
          const p = debtPersonVal.toLowerCase();
          const am = a.person.trim().toLowerCase() === p ? 0 : 1;
          const bm = b.person.trim().toLowerCase() === p ? 0 : 1;
          if (am !== bm) return am - bm;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        })
    : [];

  const filteredCats = categories.filter((c) => {
    if (c.type === txType) return true;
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
    if (isDebt && (data.syncToDebt ?? true) && debtMode === "MERGE" && !debtAnalysis?.isRepayment && !targetDebtId) {
      toast.warning("Vui lòng chọn khoản nợ cần gộp, hoặc chọn \"Tạo khoản nợ mới\"");
      return;
    }
    const formData = new FormData();
    formData.append("amount", String(data.amount));
    formData.append("type", data.type);
    if (data.walletId) formData.append("walletId", data.walletId);
    if (foreignWallet && original > 0) formData.append("originalAmount", String(original));
    formData.append("categoryId", data.categoryId);
    if (data.debtPerson) formData.append("debtPerson", data.debtPerson);
    formData.append("syncToDebt", String(data.syncToDebt ?? true));
    if (isDebt) {
      formData.append("debtMode", debtMode);
      if (targetDebtId) formData.append("targetDebtId", targetDebtId);
    }
    if (data.tag) {
      formData.append("tag", data.tag);
    }
    if (data.description || data.note) {
      formData.append("note", (data.description || data.note)!);
      formData.append("description", (data.description || data.note)!);
    }
    if (labels.length) formData.append("labels", JSON.stringify(labels));
    if (evidenceUrl) {
      formData.append("evidenceUrl", evidenceUrl);
    }
    formData.append("recordedAt", data.recordedAt.toISOString());
    const result = await createTransaction(formData);
    if (result?.success) {
      toast.success("Đã ghi nhận giao dịch thành công");
      setIsNavigating(true);
      router.push(txListUrl());
    } else if ((result as any)?.error) {
      const errObj = (result as any).error;
      const msg =
        typeof errObj === "string"
          ? errObj
          : Object.values(errObj).flat()[0] || "Không thể lưu giao dịch";
      toast.error(String(msg));
    }
  }

  const inputStyle = txInputStyle;

  const labelStyle = txLabelStyle;

  const now = new Date();
  const localNow = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);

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
        <h1 style={{ fontSize: "20px", fontWeight: 700 }}>Thêm giao dịch</h1>
      </div>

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
            <label htmlFor="tx-new-amount"
              style={{
                display: "block",
                fontSize: "13px",
                fontWeight: 500,
                color: "var(--foreground-muted)",
                marginBottom: "6px",
              }}
            >
              Số tiền (₫) *
            </label>
            <SmartCurrencyInput
              id="tx-new-amount"
              value={currentAmount ?? ""}
              onChangeValue={(val) => setValue("amount", val, { shouldValidate: true })}
              placeholder="0"
              showQuickButtons
              showWordsPreview
              style={{
                ...txAmountInputStyle,
                fontSize: "22px",
                fontWeight: 700,
                borderColor: errors.amount ? "var(--color-danger)" : "var(--border-strong)",
              }}
            />
            {errors.amount && (
              <p style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                {errors.amount.message}
              </p>
            )}
          </div>

          {/* Wallet if available */}
          {wallets.length > 0 && (
            <div>
              <label htmlFor="tx-new-walletId" style={labelStyle}>
                Ví tiền
              </label>
              <select
                id="tx-new-walletId"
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
                    onChange={(amount, vnd) => {
                      setOriginal(amount);
                      if (vnd > 0) setValue("amount", vnd, { shouldValidate: true });
                    }} />
                </div>
              )}
            </div>
          )}

          {/* Ghi chú / Mô tả (đứng trước Danh mục để gợi ý danh mục kịp chạy) */}
          <div>
            <label htmlFor="tx-new-description"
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
              id="tx-new-description"
              {...register("description")}
              placeholder="VD: Ăn trưa với đồng nghiệp, Mua tại cửa hàng..."
              style={inputStyle}
            />
          </div>

          {/* Category */}
          <div>
            <label htmlFor="tx-new-categoryId" style={labelStyle}>
              Danh mục *
            </label>
            <select
              id="tx-new-categoryId"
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
            {catSuggestion && selectedCatId === catSuggestion.categoryId && (
              <p className="text-[11px] font-medium text-sky-700 mt-1" role="status">
                ✨ Tự gợi ý: {catSuggestion.reason}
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
                    Ghi nhận đối tác để đối chiếu hoặc tự động đồng bộ vào tab Sổ nợ
                  </p>
                </div>
              </div>

              <div>
                <label htmlFor="tx-new-debtPerson" className="block text-xs font-semibold text-foreground mb-1">
                  Người sở hữu / Đối tác (Người vay hoặc cho vay) *
                </label>
                <input
                  id="tx-new-debtPerson"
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

              <label className="flex items-start gap-2.5 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  {...register("syncToDebt")}
                  defaultChecked={true}
                  className="mt-0.5 w-4 h-4 rounded text-primary focus:ring-primary/20 accent-primary cursor-pointer"
                />
                <div>
                  <span className="text-xs font-medium text-foreground block">
                    Tự động đồng bộ ngay vào Sổ nợ
                  </span>
                  <span className="text-[11px] text-muted-foreground block leading-tight">
                    Ghi theo đúng ngày giao dịch. Bạn chọn tạo khoản nợ mới hoặc gộp vào khoản nợ cũ bên dưới.
                  </span>
                </div>
              </label>

              {(syncToDebtVal ?? true) !== false && debtAnalysis && (
                debtAnalysis.isRepayment ? (
                  <div className="space-y-1">
                    <label htmlFor="tx-new-debt-target" className="block text-xs font-semibold text-foreground">
                      Ghi nhận trả nợ vào khoản
                    </label>
                    <select
                      id="tx-new-debt-target"
                      value={targetDebtId}
                      onChange={(e) => setTargetDebtId(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="">Tự động: khoản chưa trả cũ nhất của người này</option>
                      {candidateDebts.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.person} · {formatDate(d.createdAt)} · còn {formatCurrency(d.amount - d.paidAmount)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      {(["NEW", "MERGE"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => {
                            setDebtMode(mode);
                            if (mode === "NEW") setTargetDebtId("");
                          }}
                          className={`text-xs font-semibold rounded-lg border px-2 py-2 cursor-pointer transition-colors ${
                            debtMode === mode
                              ? "border-primary bg-primary/10 text-primary"
                              : "border-border text-muted-foreground hover:bg-muted/40"
                          }`}
                        >
                          {mode === "NEW" ? "🆕 Tạo khoản nợ mới" : "➕ Gộp vào khoản nợ cũ"}
                        </button>
                      ))}
                    </div>
                    {debtMode === "MERGE" && (
                      candidateDebts.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                          Chưa có khoản nợ nào đang mở cùng chiều để gộp — giao dịch sẽ cần tạo khoản nợ mới.
                        </p>
                      ) : (
                        <>
                          <select
                            value={targetDebtId}
                            onChange={(e) => setTargetDebtId(e.target.value)}
                            style={inputStyle}
                          >
                            <option value="">-- Chọn khoản nợ cần gộp --</option>
                            {candidateDebts.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.person} · {formatDate(d.createdAt)} · nợ {formatCurrency(d.amount)} (còn {formatCurrency(d.amount - d.paidAmount)})
                              </option>
                            ))}
                          </select>
                          <p className="text-[11px] text-muted-foreground leading-tight">
                            Số tiền sẽ được cộng vào khoản đã chọn và lưu thành một dòng lịch sử trong khoản nợ đó.
                          </p>
                        </>
                      )
                    )}
                  </div>
                )
              )}
            </div>
          )}

          {/* Date/Time */}
          <div>
            <label htmlFor="tx-new-recordedAt"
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
              id="tx-new-recordedAt"
              type="datetime-local"
              required
              aria-invalid={errors.recordedAt ? true : undefined}
              aria-describedby={errors.recordedAt ? "tx-new-recordedAt-error" : undefined}
              defaultValue={localNow}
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
              <p id="tx-new-recordedAt-error" role="alert" style={{ fontSize: "12px", color: "var(--color-danger)", marginTop: "3px" }}>
                {String(errors.recordedAt.message || "Vui lòng chọn thời điểm giao dịch")}
              </p>
            )}
          </div>

          {/* Tag chi tiết (Tách riêng khỏi Mô tả) */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="tx-new-tag"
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
              id="tx-new-tag"
              {...register("tag")}
              placeholder="Chọn tag gợi ý ở trên hoặc tự nhập tag..."
              style={inputStyle}
            />
          </div>

          <div>
            <label htmlFor="tx-new-labels" style={labelStyle}>
              Nhãn (Tùy chọn)
            </label>
            <LabelInput id="tx-new-labels" value={labels} onChange={setLabels} suggestions={labelNames} />
          </div>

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
            {isLoading ? (isNavigating ? "Đang chuyển trang..." : "Đang lưu...") : "Lưu giao dịch"}
          </button>
        </div>
      </form>
    </div>
  );
}
