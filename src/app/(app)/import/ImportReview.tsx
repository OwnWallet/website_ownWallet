"use client";

import { useState, useTransition } from "react";
import type { ParsedTransaction } from "@/schemas/ai-import";
import { confirmAiImport } from "@/actions/ai-import";
import { useRouter } from "next/navigation";
import { formatCurrency, formatMetric, maskAccountNumber } from "@/lib/utils";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { extractMerchantKey } from "@/lib/category-rules";
import {
  getWalletKind,
  matchesDetectedAccount,
  suggestCardPaymentTransfer,
  WALLET_KIND_EMOJI,
  type WalletKind,
} from "@/lib/credit-card";
import { TRANSFER_CATEGORY_NAME } from "@/lib/finance";
import { suggestStatementTag } from "@/lib/constants";
import { RowTagCell, RowEvidenceCell, cleanTag } from "./ImportRowExtras";

/**
 * Tổng dung lượng ảnh hóa đơn (ký tự data URL) tối đa trong một lần xác nhận —
 * dưới giới hạn body ~4,5 MB của Vercel cho Server Action.
 */
const MAX_TOTAL_EVIDENCE_CHARS = 4_000_000;

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface ReviewRow extends ParsedTransaction {
  _id: string; // unique key cho list
  _selected: boolean;
  /** Chuyển khoản nội bộ (VD thanh toán thẻ tín dụng) — không tính là thu/chi */
  _isTransfer: boolean;
  /** Người dùng đã tự bật/tắt — không tự gợi ý lại khi đổi tài khoản */
  _transferManual: boolean;
  /** Tài khoản phía bên kia của chuyển khoản ("" = chỉ ghi một phía) */
  _counterpartWalletId: string;
  /** Người dùng đã tự chọn tài khoản đối ứng — không tự gợi ý lại */
  _counterpartManual: boolean;
  /** Tag chi tiết (lưu thành "[Tag: ...]" trong ghi chú) */
  _tag: string;
  /** Người dùng đã tự sửa tag — không tự gợi ý lại khi đổi danh mục */
  _tagManual: boolean;
  /** 1 ảnh hóa đơn / biên lai (data URL đã nén) */
  _evidenceUrl: string | null;
}

/** Dòng chưa có gợi ý chuyển khoản / tài khoản đối ứng. */
type RowDraft = Omit<ReviewRow, "_isTransfer" | "_counterpartWalletId"> & {
  _isTransfer?: boolean;
  _counterpartWalletId?: string;
};

type ReviewWallet = {
  id: string;
  name: string;
  type?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
};

interface ImportReviewProps {
  transactions: ParsedTransaction[];
  totalFound: number;
  skipped: number;
  duplicateCount?: number;
  ruleAppliedCount?: number;
  historyAppliedCount?: number;
  modeUsed?: "local" | "ai-fallback-local" | "ai";
  fallbackReason?: string;
  detectedBank?: string;
  detectedAccountNumber?: string;
  wallets?: ReviewWallet[];
  categories?: { id: string; name: string; type: string; color?: string; icon?: string | null }[];
  onReset: () => void;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function formatDate(iso: string) {
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * Gợi ý tài khoản phía bên kia của một dòng chuyển khoản:
 *  1. Tài khoản có 4 số cuối khớp một dãy số trong nội dung giao dịch.
 *  2. Sao kê ngân hàng / ví có dòng chi trả nợ thẻ và người dùng chỉ có đúng một thẻ tín dụng → thẻ đó.
 * Sao kê thẻ tín dụng: phía bên kia luôn là tài khoản ngân hàng / ví (không phải thẻ khác).
 */
function suggestCounterpartWallet(
  wallets: ReviewWallet[],
  sourceWalletId: string,
  sourceKind: WalletKind | null,
  type: string,
  note: string | undefined
): string {
  const pool = wallets.filter(
    (w) => w.id !== sourceWalletId && (sourceKind !== "CREDIT" || getWalletKind(w) !== "CREDIT")
  );
  const groups = (note ?? "").match(/\d{4,}/g) ?? [];
  if (groups.length > 0) {
    const byAcc = pool.find((w) => {
      const acc = (w.accountNumber ?? "").replace(/\D/g, "");
      return acc.length >= 4 && groups.some((g) => g === acc || g.endsWith(acc.slice(-4)));
    });
    if (byAcc) return byAcc.id;
  }
  if (sourceKind !== "CREDIT" && type === "EXPENSE") {
    const cards = pool.filter((w) => getWalletKind(w) === "CREDIT");
    if (cards.length === 1) return cards[0].id;
  }
  return "";
}

function confidenceBadge(c: number) {
  if (c >= 0.85)
    return { label: `${formatMetric(c * 100)}%`, cls: "badge-success" };
  if (c >= 0.65)
    return { label: `${formatMetric(c * 100)}%`, cls: "badge-warning" };
  return { label: `${formatMetric(c * 100)}%`, cls: "badge-danger" };
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export default function ImportReview({
  transactions,
  totalFound,
  skipped,
  duplicateCount: _duplicateCount,
  ruleAppliedCount = 0,
  historyAppliedCount = 0,
  modeUsed,
  fallbackReason,
  detectedBank,
  detectedAccountNumber,
  wallets = [],
  categories = [],
  onReset,
}: ImportReviewProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [selectedWalletId, setSelectedWalletId] = useState<string>(() => {
    if (wallets.length === 0) return "";
    // 1. Ưu tiên khớp theo Số tài khoản / 4 số cuối thẻ tín dụng trong sao kê
    if (detectedAccountNumber) {
      const byAcc = wallets.find((w) => matchesDetectedAccount(w, detectedAccountNumber));
      if (byAcc) return byAcc.id;
    }
    // 2. Ưu tiên khớp theo Tên ngân hàng phát hiện từ sao kê (Techcombank / TPBank)
    if (detectedBank) {
      const bankLower = detectedBank.toLowerCase();
      const byBank = wallets.find(
        (w) =>
          (w.bankName && w.bankName.toLowerCase().includes(bankLower)) ||
          w.name.toLowerCase().includes(bankLower)
      );
      if (byBank) return byBank.id;
    }
    return wallets[0].id;
  });

  const kindOf = (walletId: string): WalletKind | null => {
    const w = wallets.find((x) => x.id === walletId);
    return w ? getWalletKind(w) : null;
  };
  const selectedKind = kindOf(selectedWalletId);

  const autoTransfer = (kind: WalletKind | null, type: string, note: string | undefined, categoryName: string) =>
    suggestCardPaymentTransfer(kind, type, note) ||
    categoryName.trim().toLowerCase() === TRANSFER_CATEGORY_NAME.toLowerCase();

  /** Gợi ý lại cờ chuyển khoản và tài khoản đối ứng, giữ nguyên những gì người dùng đã tự chỉnh. */
  const applySuggestions = (r: RowDraft, walletId: string, kind: WalletKind | null): ReviewRow => {
    const isTransfer =
      r._transferManual && r._isTransfer !== undefined ? r._isTransfer : autoTransfer(kind, r.type, r.note, r.categoryName);
    const counterpart =
      r._counterpartManual && r._counterpartWalletId !== undefined && r._counterpartWalletId !== walletId
        ? r._counterpartWalletId
        : suggestCounterpartWallet(wallets, walletId, kind, r.type, r.note);
    return { ...r, _isTransfer: isTransfer, _counterpartWalletId: counterpart };
  };

  // Tự động bỏ chọn các giao dịch bị phát hiện trùng lặp với Database
  const [rows, setRows] = useState<ReviewRow[]>(() =>
    transactions.map((t, i) =>
      applySuggestions(
        {
          ...t,
          _id: `row-${i}`,
          _selected: !t.duplicateInfo?.isDuplicate,
          _transferManual: false,
          _counterpartManual: false,
          // Phiên cũ lưu trong sessionStorage có thể chưa có trường tag → tự gợi ý lại
          _tag: (t.tag ?? "").trim() || suggestStatementTag(t.note, t.categoryName),
          _tagManual: false,
          _evidenceUrl: null,
        },
        selectedWalletId,
        selectedKind
      )
    )
  );

  // Đổi tài khoản nhận → gợi ý lại các dòng thanh toán thẻ (trừ dòng người dùng đã tự chỉnh)
  const changeWallet = (walletId: string) => {
    setSelectedWalletId(walletId);
    const kind = kindOf(walletId);
    setRows((prev) => prev.map((r) => applySuggestions(r, walletId, kind)));
  };

  const setRowTransfer = (id: string, value: boolean) =>
    setRows((prev) => prev.map((r) => (r._id === id ? { ...r, _isTransfer: value, _transferManual: true } : r)));

  const setRowCounterpart = (id: string, walletId: string) =>
    setRows((prev) =>
      prev.map((r) => (r._id === id ? { ...r, _counterpartWalletId: walletId, _counterpartManual: true } : r))
    );

  // Tài khoản có thể làm phía bên kia của chuyển khoản (khác tài khoản đang import)
  const counterpartOptions = wallets.filter(
    (w) => w.id !== selectedWalletId && (selectedKind !== "CREDIT" || getWalletKind(w) !== "CREDIT")
  );

  const transferCount = rows.filter((r) => r._selected && r._isTransfer).length;

  // ── Tag chi tiết & ảnh hóa đơn ──
  const setRowTag = (id: string, tag: string) =>
    setRows((prev) => prev.map((r) => (r._id === id ? { ...r, _tag: cleanTag(tag), _tagManual: true } : r)));

  const setRowEvidence = (id: string, url: string | null) =>
    setRows((prev) => prev.map((r) => (r._id === id ? { ...r, _evidenceUrl: url } : r)));

  // Đổi danh mục → gợi ý lại tag nếu người dùng chưa tự sửa
  const updateRowCategory = (id: string, categoryName: string) =>
    setRows((prev) =>
      prev.map((r) =>
        r._id === id
          ? { ...r, categoryName, _tag: r._tagManual ? r._tag : suggestStatementTag(r.note, categoryName) }
          : r
      )
    );

  const [bulkTag, setBulkTag] = useState("");
  const applyBulkTag = (tag: string) => {
    const clean = cleanTag(tag);
    setRows((prev) => prev.map((r) => (r._selected ? { ...r, _tag: clean, _tagManual: true } : r)));
  };
  const taggedCount = rows.filter((r) => r._selected && r._tag).length;
  const evidenceCount = rows.filter((r) => r._selected && r._evidenceUrl).length;

  const [filterMode, setFilterMode] = useState<"all" | "valid" | "duplicate">("all");

  const [importResult, setImportResult] = useState<{
    success: boolean;
    imported?: number;
    learnedRules?: number;
    counterpartCreated?: number;
    counterpartMatched?: number;
    error?: string;
  } | null>(null);

  // Thống kê trùng lặp
  const totalDuplicates = rows.filter((r) => r.duplicateInfo?.isDuplicate).length;
  const totalValid = rows.length - totalDuplicates;
  const selectedCount = rows.filter((r) => r._selected).length;

  // Dòng đã sửa danh mục so với gợi ý (và có từ khóa người bán) → sẽ được học thành quy tắc
  const isCorrected = (r: ReviewRow) =>
    r.suggestedCategoryName !== undefined &&
    Boolean(r.categoryName) &&
    r.categoryName.trim().toLowerCase() !== r.suggestedCategoryName.trim().toLowerCase() &&
    extractMerchantKey(r.note) !== null;
  const pendingLearnCount = rows.filter((r) => r._selected && isCorrected(r)).length;

  // Lọc danh sách theo filterMode
  const visibleRows = rows.filter((r) => {
    if (filterMode === "valid") return !r.duplicateInfo?.isDuplicate;
    if (filterMode === "duplicate") return Boolean(r.duplicateInfo?.isDuplicate);
    return true;
  });

  // ── Select all toggle ──
  const allVisibleSelected = visibleRows.length > 0 && visibleRows.every((r) => r._selected);
  const toggleAllVisible = () => {
    const nextState = !allVisibleSelected;
    const visibleIds = new Set(visibleRows.map((r) => r._id));
    setRows((prev) =>
      prev.map((r) => (visibleIds.has(r._id) ? { ...r, _selected: nextState } : r))
    );
  };

  // ── Toggle single row ──
  const toggleRow = (id: string) =>
    setRows((prev) =>
      prev.map((r) => (r._id === id ? { ...r, _selected: !r._selected } : r))
    );

  // ── Thao tác nhanh trùng lặp ──
  const deselectDuplicates = () => {
    setRows((prev) =>
      prev.map((r) => (r.duplicateInfo?.isDuplicate ? { ...r, _selected: false } : r))
    );
  };

  const selectValidOnly = () => {
    setRows((prev) =>
      prev.map((r) => ({ ...r, _selected: !r.duplicateInfo?.isDuplicate }))
    );
  };

  // ── Edit cell ──
  const updateRow = (id: string, field: keyof ParsedTransaction, value: string | number) =>
    setRows((prev) =>
      prev.map((r) => (r._id === id ? { ...r, [field]: value } : r))
    );

  // ── Change type + reset category ──
  const updateRowType = (id: string, newType: string) =>
    setRows((prev) =>
      prev.map((r) =>
        r._id === id
          ? {
              ...r,
              type: newType as "INCOME" | "EXPENSE",
              categoryName: "",
              _tag: r._tagManual ? r._tag : suggestStatementTag(r.note, ""),
              _isTransfer: r._transferManual ? r._isTransfer : suggestCardPaymentTransfer(selectedKind, newType, r.note),
              _counterpartWalletId: r._counterpartManual
                ? r._counterpartWalletId
                : suggestCounterpartWallet(wallets, selectedWalletId, selectedKind, newType, r.note),
            }
          : r
      )
    );

  // ── Confirm import ──
  const handleConfirm = () => {
    const selected = rows.filter((r) => r._selected);
    if (selected.length === 0) return;

    const totalEvidenceChars = selected.reduce((sum, r) => sum + (r._evidenceUrl?.length ?? 0), 0);
    if (totalEvidenceChars > MAX_TOTAL_EVIDENCE_CHARS) {
      setImportResult({
        success: false,
        error: `Tổng dung lượng ảnh hóa đơn quá lớn (${evidenceCount} ảnh). Hãy bớt ảnh hoặc chia thành nhiều lần import.`,
      });
      return;
    }

    startTransition(async () => {
      const result = await confirmAiImport({
        walletId: selectedWalletId || null,
        transactions: selected.map(
          ({ amount, type, categoryName, note, recordedAt, suggestedCategoryName, ruleKeyword, _isTransfer, _counterpartWalletId, _tag, _evidenceUrl }) => ({
            amount,
            type,
            categoryName: _isTransfer ? TRANSFER_CATEGORY_NAME : categoryName,
            note,
            recordedAt,
            suggestedCategoryName,
            ruleKeyword,
            isTransfer: _isTransfer,
            counterpartWalletId:
              _isTransfer && _counterpartWalletId && _counterpartWalletId !== selectedWalletId
                ? _counterpartWalletId
                : null,
            tag: _tag,
            evidenceUrl: _evidenceUrl,
          })
        ),
      });

      setImportResult(result);
      if (result.success) {
        try {
          sessionStorage.removeItem("ownwallet_ai_import_review_v1");
        } catch {
          // Ignore storage error
        }
        setTimeout(() => {
          onReset();
          router.push("/transactions");
        }, 1800);
      }
    });
  };

  // ── Success state ──
  if (importResult?.success) {
    return (
      <div className="import-success-card">
        <div className="success-icon">✅</div>
        <h2 className="text-2xl font-bold mb-2">Import thành công!</h2>
        <p className="text-muted">
          Đã thêm <strong className="text-income">{importResult.imported} giao dịch</strong> vào OwnWallet.
        </p>
        {(Boolean(importResult.counterpartCreated) || Boolean(importResult.counterpartMatched)) && (
          <p className="text-sm mt-2">
            ↔ Chuyển khoản nội bộ:{" "}
            {Boolean(importResult.counterpartCreated) && (
              <>đã ghi thêm <strong>{importResult.counterpartCreated}</strong> giao dịch ở tài khoản bên kia</>
            )}
            {Boolean(importResult.counterpartCreated) && Boolean(importResult.counterpartMatched) && "; "}
            {Boolean(importResult.counterpartMatched) && (
              <><strong>{importResult.counterpartMatched}</strong> giao dịch đã có sẵn nên không ghi lại</>
            )}
            .
          </p>
        )}
        {Boolean(importResult.learnedRules) && (
          <p className="text-sm mt-2">
            📌 Đã ghi nhớ <strong>{importResult.learnedRules} quy tắc phân loại</strong> từ các danh mục bạn sửa — lần import sau sẽ tự áp dụng.
          </p>
        )}
        <p className="text-subtle text-sm mt-1">Đang chuyển hướng về Giao dịch…</p>
      </div>
    );
  }

  return (
    <div className="review-wrapper space-y-4">
      {modeUsed === "ai-fallback-local" && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
          <span className="text-base leading-none shrink-0">⚡</span>
          <div>
            <strong>Tự động dự phòng không cần AI:</strong> Máy chủ AI hiện đang bận hoặc hết hạn ngạch, hệ thống đã tự động chuyển sang <strong>Bộ đọc Sao kê PDF/Bảng nội bộ</strong> và bóc tách thành công {totalFound} giao dịch cho bạn.
            {fallbackReason && (
              <span className="block text-[11px] text-amber-700 mt-0.5">
                (Chi tiết AI: {fallbackReason})
              </span>
            )}
          </div>
        </div>
      )}

      {modeUsed === "local" && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
          <span>⚡</span>
          <span>
            Đã đọc tự động bằng <strong>Bộ đọc Sao kê Nội bộ (Không dùng AI)</strong> — số liệu lấy trực tiếp từ file, danh mục được gợi ý theo lịch sử của bạn và từ khóa.
          </span>
        </div>
      )}

      {historyAppliedCount > 0 && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs leading-relaxed">
          <span className="text-base leading-none shrink-0">🕘</span>
          <span>
            Đã gợi ý danh mục cho <strong>{historyAppliedCount} giao dịch</strong> dựa trên các giao dịch cũ của bạn (cùng người nhận / nội dung tương tự).
          </span>
        </div>
      )}

      {(ruleAppliedCount > 0 || pendingLearnCount > 0) && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-violet-50 border border-violet-200 text-violet-900 text-xs leading-relaxed">
          <span className="text-base leading-none shrink-0">📌</span>
          <div>
            {ruleAppliedCount > 0 && (
              <span className="block">
                Đã tự phân loại <strong>{ruleAppliedCount} giao dịch</strong> theo quy tắc bạn từng dạy.
              </span>
            )}
            {pendingLearnCount > 0 && (
              <span className="block">
                Bạn đã sửa danh mục <strong>{pendingLearnCount} dòng</strong> — các lựa chọn này sẽ được ghi nhớ khi bạn xác nhận import.
              </span>
            )}
            <span className="block text-[11px] text-violet-700 mt-0.5">Xem / xóa quy tắc tại Cài đặt → Quy tắc phân loại.</span>
          </div>
        </div>
      )}

      {/* ── Header stats & Duplicate Alert Banner ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="review-stats">
          <div className="stat-chip stat-found">
            <span>📄</span>
            <span>Tìm thấy <strong>{totalFound}</strong></span>
          </div>
          {totalDuplicates > 0 && (
            <div className="stat-chip border-amber-300 bg-amber-50 text-amber-800">
              <span>⚠️</span>
              <span>Trùng lặp: <strong>{totalDuplicates}</strong> (Đã tự động bỏ chọn)</span>
            </div>
          )}
          <div className="stat-chip stat-selected">
            <span>☑️</span>
            <span>Sẵn sàng import: <strong>{selectedCount}</strong> / {rows.length}</span>
          </div>
          {skipped > 0 && (
            <div className="stat-chip stat-skipped">
              <span>⚠️</span>
              <span>Bỏ qua <strong>{skipped}</strong></span>
            </div>
          )}
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-semibold">
          <button
            type="button"
            onClick={() => setFilterMode("all")}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              filterMode === "all" ? "bg-white shadow-2xs text-foreground font-bold" : "text-slate-600 hover:text-foreground"
            }`}
          >
            Tất cả ({rows.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode("valid")}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              filterMode === "valid" ? "bg-white shadow-2xs text-emerald-700 font-bold" : "text-slate-600 hover:text-emerald-700"
            }`}
          >
            Hợp lệ ({totalValid})
          </button>
          {totalDuplicates > 0 && (
            <button
              type="button"
              onClick={() => setFilterMode("duplicate")}
              className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                filterMode === "duplicate" ? "bg-white shadow-2xs text-amber-700 font-bold" : "text-slate-600 hover:text-amber-700"
              }`}
            >
              Trùng lặp ({totalDuplicates})
            </button>
          )}
        </div>
      </div>

      {/* Duplicate Warning Notice */}
      {totalDuplicates > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl bg-amber-50/90 border border-amber-200/80 text-amber-900 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-base">🛡️</span>
            <div>
              <span className="font-bold">Đã đối chiếu với cơ sở dữ liệu:</span> Phát hiện {totalDuplicates} giao dịch đã tồn tại hoặc trùng lặp tiềm ẩn.
              Hệ thống đã <strong>tự động bỏ chọn</strong> các mục này để tránh duplicate dữ liệu.
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={deselectDuplicates}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white hover:bg-amber-100/60 font-semibold cursor-pointer transition-colors"
            >
              Bỏ chọn lại tất cả trùng lặp
            </button>
            <button
              type="button"
              onClick={selectValidOnly}
              className="px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 font-semibold cursor-pointer transition-colors"
            >
              Chỉ chọn mục hợp lệ
            </button>
          </div>
        </div>
      )}

      {/* ── Wallet Selector ── */}
      {wallets.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-card border border-border rounded-xl shadow-2xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-orange-500/15 flex items-center justify-center text-orange-600 text-base">
              💳
            </div>
            <div>
              <span className="text-xs font-bold text-foreground block">
                Tài khoản nhận giao dịch:
              </span>
              <span className="text-[11px] text-muted-foreground">
                Tất cả giao dịch import được chọn sẽ liên kết với tài khoản này
              </span>
            </div>
          </div>
          <select
            value={selectedWalletId}
            onChange={(e) => changeWallet(e.target.value)}
            className="text-xs font-bold px-3 py-2 rounded-lg border border-border bg-card text-foreground outline-none cursor-pointer focus:border-primary shrink-0 shadow-2xs"
          >
            {wallets.map((w) => (
              <option key={w.id} value={w.id}>
                {WALLET_KIND_EMOJI[getWalletKind(w)]} {w.name}{" "}
                {getWalletKind(w) === "CREDIT"
                  ? `(Thẻ tín dụng${w.accountNumber ? ` •••• ${w.accountNumber.slice(-4)}` : ""})`
                  : w.accountNumber && w.bankName !== "CASH"
                  ? `(STK: ${maskAccountNumber(w.accountNumber)})`
                  : ""}
              </option>
            ))}
            <option value="">-- Chưa gán tài khoản --</option>
          </select>
        </div>
      )}

      {(selectedKind === "CREDIT" || transferCount > 0) && (
        <div className="p-3 rounded-xl border border-indigo-200 bg-indigo-50/70 text-xs text-indigo-900 space-y-1">
          {selectedKind === "CREDIT" && (
            <p>
              <span className="font-bold">💳 Sao kê thẻ tín dụng:</span> chi tiêu bằng thẻ làm tăng dư nợ; các khoản
              thanh toán thẻ được ghi là <span className="font-semibold">chuyển khoản nội bộ</span> (giảm dư nợ, không tính là thu nhập).
            </p>
          )}
          {transferCount > 0 && (
            <p>
              ↔ Có <span className="font-bold">{transferCount}</span> giao dịch được đánh dấu chuyển khoản nội bộ — sẽ không
              tính vào tổng thu/chi. Bấm &quot;Bỏ&quot; ở từng dòng nếu đó là thu/chi thật.
            </p>
          )}
        </div>
      )}

      {/* ── Error message ── */}
      {importResult?.error && (
        <div className="error-banner">⚠️ {importResult.error}</div>
      )}

      {/* ── Gán Tag hàng loạt ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl border border-orange-200/80 bg-orange-50/60 text-xs">
        <div className="text-orange-900">
          <span className="font-bold">🏷️ Tag chi tiết và ảnh hóa đơn:</span> {taggedCount}/{selectedCount} dòng đã có tag
          {evidenceCount > 0 ? ` · ${evidenceCount} ảnh đính kèm` : ""}. Bấm vào ô Tag để chọn gợi ý hoặc tự nhập; ô Ảnh để thêm 1 ảnh hóa đơn cho mỗi dòng.
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            id="bulk-tag-input"
            type="text"
            value={bulkTag}
            maxLength={60}
            onChange={(e) => setBulkTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && cleanTag(bulkTag)) {
                e.preventDefault();
                applyBulkTag(bulkTag);
              }
            }}
            placeholder="Tag cho các dòng đã chọn"
            className="w-44 rounded-lg border border-orange-200 bg-white px-2.5 py-1.5 outline-none focus:border-orange-400"
          />
          <button
            type="button"
            onClick={() => applyBulkTag(bulkTag)}
            disabled={!cleanTag(bulkTag) || selectedCount === 0}
            className="px-2.5 py-1.5 rounded-lg bg-orange-600 text-white font-semibold hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            Gán cho {selectedCount} dòng
          </button>
          <button
            type="button"
            onClick={() => applyBulkTag("")}
            disabled={taggedCount === 0}
            className="px-2.5 py-1.5 rounded-lg border border-orange-200 bg-white text-orange-800 font-semibold hover:bg-orange-100/60 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            title="Xóa tag của các dòng đã chọn"
          >
            Xóa tag
          </button>
        </div>
      </div>

      {/* ── Table ── */}
      <div className="review-table-wrapper">
        <table className="review-table">
          <thead>
            <tr>
              <th className="w-10 text-center">
                <input
                  id="select-all-toggle"
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleAllVisible}
                  className="row-checkbox"
                  title="Chọn / Bỏ chọn tất cả mục hiển thị"
                />
              </th>
              <th>Ngày giờ</th>
              <th>Loại</th>
              <th>Số tiền</th>
              <th>Danh mục</th>
              <th>Tag chi tiết</th>
              <th>Ảnh hóa đơn</th>
              <th>Ghi chú & Trạng thái đối chiếu</th>
              <th>Tin cậy</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => {
              const badge = confidenceBadge(row.confidence);
              const isDup = row.duplicateInfo?.isDuplicate;
              return (
                <tr
                  key={row._id}
                  className={`review-row transition-colors ${
                    !row._selected ? "row-deselected" : ""
                  } ${isDup ? "bg-amber-50/40 hover:bg-amber-50/70" : ""}`}
                >
                  {/* Checkbox */}
                  <td className="text-center">
                    <input
                      type="checkbox"
                      checked={row._selected}
                      onChange={() => toggleRow(row._id)}
                      className="row-checkbox cursor-pointer"
                      id={`row-check-${row._id}`}
                    />
                  </td>

                  {/* Date */}
                  <td className="cell-date text-subtle text-sm">
                    {formatDate(row.recordedAt)}
                  </td>

                  {/* Type badge */}
                  <td>
                    <select
                      id={`row-type-${row._id}`}
                      value={row.type}
                      onChange={(e) =>
                        updateRowType(row._id, e.target.value)
                      }
                      className={`type-select ${row.type === "INCOME" ? "type-income" : "type-expense"}`}
                    >
                      <option value="INCOME">Thu nhập</option>
                      <option value="EXPENSE">Chi tiêu</option>
                    </select>
                  </td>

                  <td className="cell-amount">
                    <SmartCurrencyInput
                      id={`row-amount-${row._id}`}
                      value={row.amount}
                      onChangeValue={(val) => updateRow(row._id, "amount", val)}
                      currencySymbol=""
                      className={`amount-input ${row.type === "INCOME" ? "text-income" : "text-expense"}`}
                    />
                  </td>

                  {/* Category */}
                  <td>
                    {row._isTransfer ? (
                      <div className="text-[11px] leading-tight rounded-md border border-indigo-200 bg-indigo-50 text-indigo-800 px-2 py-1.5">
                        <span className="font-bold">↔ Chuyển khoản nội bộ</span>
                        <span className="block text-[10px] text-indigo-700/80 mt-0.5">
                          {row.type === "INCOME" ? "Thanh toán vào thẻ / nhận chuyển nội bộ" : "Trả nợ thẻ / chuyển nội bộ"} · không tính thu/chi
                        </span>
                        {counterpartOptions.length > 0 && (
                          <label className="block mt-1.5 text-[10px] font-semibold text-indigo-800">
                            {row.type === "EXPENSE" ? "Chuyển tới" : "Nhận từ"}
                            <select
                              id={`row-counterpart-${row._id}`}
                              value={row._counterpartWalletId}
                              onChange={(e) => setRowCounterpart(row._id, e.target.value)}
                              className="mt-0.5 block w-full rounded border border-indigo-200 bg-white px-1.5 py-1 text-[11px] font-normal text-foreground"
                            >
                              <option value="">— Chỉ ghi phía này —</option>
                              {counterpartOptions.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {WALLET_KIND_EMOJI[getWalletKind(w)]} {w.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {!row._counterpartWalletId && (
                          <span className="block text-[10px] text-amber-700 mt-1">
                            Chưa chọn tài khoản bên kia: số dư / dư nợ của tài khoản đó sẽ không thay đổi.
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setRowTransfer(row._id, false)}
                          className="mt-1 text-[10px] font-semibold underline cursor-pointer"
                        >
                          Bỏ — đây là thu/chi thật
                        </button>
                      </div>
                    ) : (
                      <>
                        <select
                          id={`row-cat-${row._id}`}
                          value={row.categoryName}
                          onChange={(e) => updateRowCategory(row._id, e.target.value)}
                          className="cat-input"
                        >
                          <option value="">-- Chọn danh mục --</option>
                          <optgroup label={row.type === "INCOME" ? "Thu nhập" : "Chi tiêu"}>
                            {categories
                              .filter((c) => c.type === row.type)
                              .map((c) => (
                                <option key={c.id} value={c.name}>
                                  {c.icon ? `${c.icon} ` : ""}{c.name}
                                </option>
                              ))}
                          </optgroup>
                          {categories.some((c) => c.type === "DEBT") && (
                            <optgroup label="Nợ & Vay">
                              {categories
                                .filter((c) => c.type === "DEBT")
                                .map((c) => (
                                  <option key={c.id} value={c.name}>
                                    {c.icon ? `${c.icon} ` : ""}{c.name}
                                  </option>
                                ))}
                            </optgroup>
                          )}
                        </select>
                        {row.categorySource === "rule" && row.categoryName === row.suggestedCategoryName && (
                          <div
                            className="mt-1 text-[10px] font-semibold text-violet-700"
                            title={row.ruleKeyword ? `Theo quy tắc: "${row.ruleKeyword}"` : undefined}
                          >
                            📌 Quy tắc{row.ruleKeyword ? `: ${row.ruleKeyword}` : ""}
                          </div>
                        )}
                        {row.categorySource === "history" && row.categoryName === row.suggestedCategoryName && (
                          <div className="mt-1 text-[10px] font-semibold text-sky-700" title="Gợi ý dựa trên giao dịch cũ của bạn">
                            🕘 Theo lịch sử
                          </div>
                        )}
                        {isCorrected(row) && (
                          <div className="mt-1 text-[10px] font-semibold text-emerald-700">
                            ✏️ Sẽ ghi nhớ: {extractMerchantKey(row.note)}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => setRowTransfer(row._id, true)}
                          className="mt-1 block text-[10px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                          title="Đánh dấu là chuyển khoản nội bộ (VD: thanh toán thẻ tín dụng)"
                        >
                          ↔ Đánh dấu chuyển khoản nội bộ
                        </button>
                      </>
                    )}
                  </td>

                  {/* Tag chi tiết */}
                  <td className="min-w-[120px]">
                    <RowTagCell
                      id={row._id}
                      tag={row._tag}
                      categoryName={row._isTransfer ? "" : row.categoryName}
                      onChange={(tag) => setRowTag(row._id, tag)}
                    />
                  </td>

                  {/* Ảnh hóa đơn (1 ảnh / dòng) */}
                  <td className="min-w-[96px]">
                    <RowEvidenceCell
                      id={row._id}
                      value={row._evidenceUrl}
                      title={`${formatDate(row.recordedAt)} · ${formatCurrency(row.amount)}${row.note ? ` · ${row.note}` : ""}`}
                      onChange={(url) => setRowEvidence(row._id, url)}
                    />
                  </td>

                  {/* Note & Duplicate Info */}
                  <td className="min-w-[220px]">
                    <input
                      id={`row-note-${row._id}`}
                      type="text"
                      value={row.note ?? ""}
                      onChange={(e) =>
                        updateRow(row._id, "note", e.target.value)
                      }
                      placeholder="Ghi chú giao dịch..."
                      className="note-input"
                    />

                    {/* Duplicate Warning Badge */}
                    {isDup && (
                      <div className="mt-1 flex items-start gap-1.5 text-[11px] text-amber-800 bg-amber-100/90 px-2 py-1 rounded-md border border-amber-200 leading-tight">
                        <span className="shrink-0 text-amber-600 font-bold">⚠️</span>
                        <div>
                          <span className="font-semibold">
                            {row.duplicateInfo?.type === "EXACT" ? "Đã có trong DB:" : "Trùng lặp tiềm ẩn:"}
                          </span>{" "}
                          <span>{row.duplicateInfo?.reason}</span>
                          {row.duplicateInfo?.matchedTx && (
                            <span className="block text-[10px] text-amber-700 mt-0.5">
                              (Khớp với GD: {formatDate(row.duplicateInfo.matchedTx.recordedAt)} ·{" "}
                              {formatCurrency(row.duplicateInfo.matchedTx.amount)}
                              {row.duplicateInfo.matchedTx.note ? ` · "${row.duplicateInfo.matchedTx.note}"` : ""})
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </td>

                  {/* Confidence badge */}
                  <td>
                    <span className={`badge ${badge.cls}`}>{badge.label}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ── Actions ── */}
      <div className="review-actions">
        <button
          id="btn-reset-import"
          type="button"
          onClick={onReset}
          className="btn-secondary"
          disabled={isPending}
        >
          ← Upload file khác
        </button>

        <button
          id="btn-confirm-import"
          type="button"
          onClick={handleConfirm}
          disabled={selectedCount === 0 || isPending}
          className="btn-primary"
        >
          {isPending
            ? "Đang lưu…"
            : `✅ Xác nhận import ${selectedCount} giao dịch`}
        </button>
      </div>
    </div>
  );
}
