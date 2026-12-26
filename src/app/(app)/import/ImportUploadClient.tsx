"use client";

import { useState, useRef, useCallback, useEffect, useSyncExternalStore } from "react";
import type { ParsedTransaction } from "@/schemas/ai-import";
import type { StatementCheck } from "@/lib/ai/localStatementParser";
import { applyDefaultTag, cleanTag, type DefaultTagMode } from "@/lib/import-tags";
import ImportReview from "./ImportReview";
import { purgeOtherUsersImportStorage, readImportStorage, writeImportStorage } from "./import-storage";
import { AiStatusBadge } from "./AiStatusBadge";
import { ColumnMapper } from "./ColumnMapper";
import type { ColumnMapping, TablePreview } from "@/lib/ai/column-mapping";
import { DEFAULT_GEMINI_MODEL, LOCAL_PARSER_MODEL, SUGGESTED_GEMINI_MODELS } from "@/lib/ai/models";
import { Upload, FileText, Table, FileSpreadsheet, AlertTriangle, Lightbulb, Brain, Square, Clock, Tag as TagIcon, X } from "lucide-react";

// ─────────────────────────────────────────────────────────────────────────────
// Types & Persistent Background State (Giữ tiến trình khi chuyển tab trong App)
// ─────────────────────────────────────────────────────────────────────────────

type UploadState =
  | { phase: "idle"; cancelledMessage?: string }
  | { phase: "uploading"; filename: string; model: string; progress: number; startedAt: number }
  | { phase: "analyzing"; filename: string; model: string; startedAt: number }
  | {
      phase: "review";
      transactions: ParsedTransaction[];
      totalFound: number;
      skipped: number;
      duplicateCount: number;
      ruleAppliedCount?: number;
      historyAppliedCount?: number;
      modeUsed?: "local" | "ai-fallback-local" | "ai";
      fallbackReason?: string;
      detectedBank?: string;
      detectedAccountNumber?: string;
      statementCheck?: StatementCheck;
      ignoredAppendixCount?: number;
      table?: TablePreview | null;
    }
  | { phase: "mapping"; table: TablePreview }
  | { phase: "error"; message: string; canRetry?: boolean; table?: TablePreview | null };

type DefaultTagState = { tag: string; mode: DefaultTagMode };

const DEFAULT_TAG_EMPTY: DefaultTagState = { tag: "", mode: "empty" };
const IDLE_STATE: UploadState = { phase: "idle" };

// Trạng thái ngoài React (giữ tiến trình khi chuyển trang). Luôn thuộc về MỘT người dùng (globalOwner):
// component của người dùng khác chỉ thấy trạng thái rỗng cho tới khi claimOwner() dọn dữ liệu cũ.
let globalOwner: string | null = null;
let globalUploadState: UploadState = IDLE_STATE;
let globalDefaultTag: DefaultTagState = DEFAULT_TAG_EMPTY;
let globalAbortController: AbortController | null = null;
let globalLastFile: File | null = null;
const stateListeners = new Set<() => void>();

function subscribe(listener: () => void) {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function notify() {
  stateListeners.forEach((listener) => listener());
}

function setGlobalState(next: UploadState) {
  globalUploadState = next;
  if (globalOwner) {
    if (next.phase === "review") writeImportStorage("review", globalOwner, next);
    else if (next.phase === "idle" || next.phase === "error") writeImportStorage("review", globalOwner, null);
  }
  notify();
}

function setDefaultTag(next: DefaultTagState) {
  globalDefaultTag = next;
  if (globalOwner) writeImportStorage("defaultTag", globalOwner, cleanTag(next.tag) ? next : null);
  notify();
}

/** Gắn trạng thái import với người dùng hiện tại; đổi tài khoản thì hủy phân tích dở và khôi phục dữ liệu của chính họ */
function claimOwner(userId: string) {
  if (globalOwner === userId) return;
  globalAbortController?.abort();
  globalAbortController = null;
  globalLastFile = null;
  globalOwner = userId;
  purgeOtherUsersImportStorage(userId);

  const review = readImportStorage("review", userId) as UploadState | null;
  globalUploadState = review?.phase === "review" && Array.isArray(review.transactions) ? review : IDLE_STATE;
  const tag = readImportStorage("defaultTag", userId) as Partial<DefaultTagState> | null;
  globalDefaultTag =
    typeof tag?.tag === "string" ? { tag: tag.tag, mode: tag.mode === "all" ? "all" : "empty" } : DEFAULT_TAG_EMPTY;
  notify();
}

const ACCEPTED = ".pdf,.xlsx,.xls,.csv";
const MAX_MB = 10;

interface ImportUploadClientProps {
  /** Người dùng đang đăng nhập — trạng thái import được tách riêng theo tài khoản */
  userId: string;
  wallets?: { id: string; name: string; type?: string | null; bankName?: string | null; accountNumber?: string | null }[];
  categories?: { id: string; name: string; type: string; color?: string; icon?: string | null }[];
  defaultModel?: string;
  /** Model Gemini theo Cài đặt (chỉ dùng khi aiAvailable) */
  aiModel?: string;
  /** Đã cấu hình Gemini API key — mới hiện tùy chọn AI */
  aiAvailable?: boolean;
  /** Tag người dùng hay dùng (từ lịch sử giao dịch) */
  recentTags?: string[];
}

const FORMAT_CHIPS = [
  { ext: "PDF", icon: <FileText size={16} className="text-rose-500" />, desc: "TPBank / Techcombank", color: "border-rose-200 bg-rose-50/50" },
  { ext: "XLSX", icon: <FileSpreadsheet size={16} className="text-emerald-500" />, desc: "Excel tùy ý", color: "border-emerald-200 bg-emerald-50/50" },
  { ext: "XLS", icon: <Table size={16} className="text-emerald-500" />, desc: "Excel cũ", color: "border-emerald-200 bg-emerald-50/50" },
  { ext: "CSV", icon: <FileText size={16} className="text-blue-500" />, desc: "CSV tùy ý", color: "border-blue-200 bg-blue-50/50" },
];

export default function ImportUploadClient({
  userId,
  wallets = [],
  categories = [],
  defaultModel = LOCAL_PARSER_MODEL,
  aiModel = DEFAULT_GEMINI_MODEL,
  aiAvailable = false,
  recentTags = [],
}: ImportUploadClientProps) {
  const state = useSyncExternalStore(
    subscribe,
    () => (globalOwner === userId ? globalUploadState : IDLE_STATE),
    () => IDLE_STATE
  );
  const [selectedModel, setSelectedModel] = useState<string>(defaultModel);
  // Tag mặc định giữ qua reload trong phiên (sessionStorage) — không mất khi chuyển trang
  const { tag: defaultTag, mode: defaultTagMode } = useSyncExternalStore(
    subscribe,
    () => (globalOwner === userId ? globalDefaultTag : DEFAULT_TAG_EMPTY),
    () => DEFAULT_TAG_EMPTY
  );
  const saveDefaultTag = (tag: string, mode: DefaultTagMode) => setDefaultTag({ tag, mode });
  const [isDragging, setIsDragging] = useState(false);
  const [now, setNow] = useState<number>(() => Date.now());
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Nhận quyền sở hữu trạng thái và khôi phục phiên rà soát dở (nếu có) từ sessionStorage
  useEffect(() => claimOwner(userId), [userId]);

  // Bộ đếm thời gian thực khi đang tải lên hoặc phân tích
  useEffect(() => {
    if (state.phase !== "uploading" && state.phase !== "analyzing") {
      return;
    }
    const timerId = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timerId);
  }, [state.phase]);

  const elapsedSeconds =
    (state.phase === "uploading" || state.phase === "analyzing") && state.startedAt
      ? Math.max(0, Math.floor((now - state.startedAt) / 1000))
      : 0;

  // ── Dừng phân tích chủ động ──
  const stopAnalysis = useCallback(() => {
    if (globalAbortController) {
      globalAbortController.abort();
      globalAbortController = null;
    }
    const currentFile =
      globalUploadState.phase === "analyzing" || globalUploadState.phase === "uploading"
        ? globalUploadState.filename
        : "";
    setGlobalState({
      phase: "idle",
      cancelledMessage: currentFile
        ? `Đã dừng phân tích file "${currentFile}". Bạn có thể chọn "⚡ Đọc trực tiếp (Không cần AI)" hoặc model khác rồi tải lại file.`
        : "Đã dừng phân tích theo yêu cầu của bạn.",
    });
  }, []);

  // ── Xử lý file ──
  const processFile = useCallback(async (file: File, overrideModel?: string, mapping?: ColumnMapping) => {
    const ext = file.name.toLowerCase().split(".").pop() ?? "";
    if (!["pdf", "xlsx", "xls", "csv"].includes(ext)) {
      setGlobalState({
        phase: "error",
        message: `Định dạng .${ext} không được hỗ trợ. Vui lòng dùng PDF, XLSX, XLS, hoặc CSV.`,
      });
      return;
    }

    if (file.size > MAX_MB * 1024 * 1024) {
      setGlobalState({
        phase: "error",
        message: `File quá lớn (${(file.size / 1024 / 1024).toFixed(1)}MB). Tối đa ${MAX_MB}MB.`,
      });
      return;
    }

    globalLastFile = file;
    const activeModel = overrideModel ?? selectedModel;

    // Hủy request cũ nếu đang chạy
    if (globalAbortController) {
      globalAbortController.abort();
    }
    const controller = new AbortController();
    globalAbortController = controller;

    const startedAt = Date.now();
    setGlobalState({ phase: "uploading", filename: file.name, model: activeModel, progress: 30, startedAt });

    const formData = new FormData();
    formData.append("file", file);
    formData.append("model", activeModel);
    if (mapping) formData.append("mapping", JSON.stringify(mapping));

    setGlobalState({ phase: "analyzing", filename: file.name, model: activeModel, startedAt });

    try {
      const res = await fetch("/api/ai/import", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;
      globalAbortController = null;

      const data = await res.json();

      if (!res.ok || !data.success) {
        setGlobalState({
          phase: "error",
          message: data.error ?? "Lỗi không xác định từ máy chủ.",
          canRetry: true,
          table: data.table,
        });
        return;
      }

      setGlobalState({
        phase: "review",
        transactions: applyDefaultTag(data.transactions as ParsedTransaction[], defaultTag, defaultTagMode),
        totalFound: data.totalFound,
        skipped: data.skipped,
        duplicateCount: data.duplicateCount ?? 0,
        ruleAppliedCount: data.ruleAppliedCount ?? 0,
        historyAppliedCount: data.historyAppliedCount ?? 0,
        modeUsed: data.modeUsed,
        fallbackReason: data.fallbackReason,
        detectedBank: data.detectedBank,
        detectedAccountNumber: data.detectedAccountNumber,
        statementCheck: data.statementCheck,
        ignoredAppendixCount: data.ignoredAppendixCount,
        table: data.table,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        return;
      }
      globalAbortController = null;
      const msg = err instanceof Error ? err.message : "Không thể kết nối máy chủ.";
      setGlobalState({ phase: "error", message: msg, canRetry: true });
    }
  }, [selectedModel, defaultTag, defaultTagMode]);

  // ── Chuyển tức thì sang chế độ đọc trực tiếp không cần AI khi AI đang chạy lâu ──
  const switchToLocalParser = useCallback(() => {
    setSelectedModel("local-parser");
    if (globalLastFile) {
      processFile(globalLastFile, "local-parser");
    } else {
      stopAnalysis();
    }
  }, [processFile, stopAnalysis]);

  // ── Drag & Drop ──
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const file = e.dataTransfer.files[0];
      if (file) processFile(file);
    },
    [processFile]
  );

  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const onDragLeave = () => setIsDragging(false);

  // ── File input change ──
  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) processFile(file);
    e.target.value = "";
  };

  // ── Reset về idle ──
  const reset = () => {
    if (globalAbortController) {
      globalAbortController.abort();
      globalAbortController = null;
    }
    setGlobalState({ phase: "idle" });
  };

  const formatElapsed = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return mins > 0
      ? `${mins} phút ${String(rem).padStart(2, "0")} giây`
      : `${sec} giây`;
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Render: Review phase
  // ─────────────────────────────────────────────────────────────────────────
  if (state.phase === "mapping") {
    return (
      <ColumnMapper
        table={state.table}
        onCancel={reset}
        onSubmit={(mapping) =>
          globalLastFile
            ? processFile(globalLastFile, undefined, mapping)
            : setGlobalState({ phase: "error", message: "File không còn trong bộ nhớ. Hãy chọn lại file." })
        }
      />
    );
  }

  if (state.phase === "review") {
    const { table } = state;
    return (
      <>
      {table && globalLastFile && (
        <p className="mb-3 text-sm text-muted-foreground">
          Ngày hoặc số tiền bị đọc sai cột?{" "}
          <button type="button" onClick={() => setGlobalState({ phase: "mapping", table })} className="font-semibold text-primary hover:underline cursor-pointer">Chỉ lại cột</button>
        </p>
      )}
      <ImportReview
        transactions={state.transactions}
        totalFound={state.totalFound}
        skipped={state.skipped}
        duplicateCount={state.duplicateCount}
        ruleAppliedCount={state.ruleAppliedCount}
        historyAppliedCount={state.historyAppliedCount}
        modeUsed={state.modeUsed}
        fallbackReason={state.fallbackReason}
        detectedBank={state.detectedBank}
        detectedAccountNumber={state.detectedAccountNumber}
        statementCheck={state.statementCheck}
        ignoredAppendixCount={state.ignoredAppendixCount}
        recentTags={recentTags}
        wallets={wallets}
        categories={categories}
        onImported={() => writeImportStorage("review", userId, null)}
        onReset={reset}
      />
      </>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Render: Upload / Analyzing / Error
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* ── Hero Card ── */}
      <div className="card bg-gradient-to-br from-orange-50/80 via-amber-50/40 to-white border-orange-200/60 p-6 sm:p-8 text-center relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(251,146,60,0.08),transparent_50%)]" />
        <div className="relative z-10">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white text-2xl shadow-lg shadow-orange-500/20 mx-auto mb-4">
            ⚡
          </div>
          <h2 className="text-xl font-bold text-foreground mb-2">Import Sao Kê Tài Chính</h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto leading-relaxed">
            Upload sao kê ngân hàng (PDF Techcombank, TPBank…) hoặc bảng Excel / CSV.
            <br />
            Đọc tự động ngay trên máy chủ, <strong>không cần AI hay API key</strong> — danh mục được gợi ý theo lịch sử giao dịch của bạn.
            {aiAvailable && <> Có thể bật <strong>Gemini AI</strong> cho file khó đọc.</>}
          </p>
        </div>
      </div>

      {/* ── Drop zone ── */}
      {(state.phase === "idle" || state.phase === "error") && (
        <>
          {/* ── Model Selector Bar ── */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-white border border-border-strong/90 rounded-2xl shadow-xs">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <div className="w-8 h-8 rounded-xl bg-orange-100 text-orange-600 flex items-center justify-center shrink-0 shadow-2xs">
                <Brain size={17} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-foreground flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Chế độ / Model trích xuất:</span>
                  <span className="text-[10px] font-medium bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-200">
                    {selectedModel === LOCAL_PARSER_MODEL
                      ? "⚡ Tự động (Không cần AI)"
                      : "🤖 AI + Tự động dự phòng khi AI lỗi"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {selectedModel === LOCAL_PARSER_MODEL
                    ? "Đọc trực tiếp sao kê PDF & Excel/CSV trong < 1 giây; gợi ý danh mục theo lịch sử và quy tắc bạn đã dạy"
                    : "Dùng AI phân tích; tự động chuyển sang bộ đọc nội bộ nếu máy chủ AI quá tải"}
                </p>
              </div>
            </div>

            {aiAvailable && (
            <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
              <select
                id="ai-import-model-select"
                aria-label="Chế độ đọc file"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                className="w-full sm:w-auto max-w-full min-w-0 bg-slate-50 border border-slate-300 hover:border-orange-400 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-800 outline-none focus:border-orange-500 focus:ring-1 focus:ring-orange-500 cursor-pointer transition-colors shadow-2xs"
              >
                <option value={LOCAL_PARSER_MODEL}>⚡ Tự động (Không cần AI - &lt; 1s)</option>
                {!SUGGESTED_GEMINI_MODELS.some((m) => m.id === aiModel) && (
                  <option value={aiModel}>🤖 {aiModel} (theo Cài đặt)</option>
                )}
                {SUGGESTED_GEMINI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>🤖 {m.label}</option>
                ))}
              </select>
            </div>
            )}
          </div>

          {/* Trạng thái AI thực tế của model đang chọn (chỉ khi dùng AI) */}
          {aiAvailable && selectedModel !== LOCAL_PARSER_MODEL && (
            <div className="flex justify-end -mt-3 min-w-0">
              <AiStatusBadge model={selectedModel} />
            </div>
          )}

          {/* ── Tag mặc định khi import (tùy chọn) ── */}
          <div className="p-3.5 bg-white border border-border-strong/90 rounded-2xl shadow-xs space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <label htmlFor="import-default-tag" className="flex items-center gap-2 min-w-0 sm:w-56 shrink-0">
                <span className="w-8 h-8 rounded-xl bg-orange-100 text-orange-700 flex items-center justify-center shrink-0">
                  <TagIcon size={16} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-foreground">Tag mặc định khi import</span>
                  <span className="block text-xs text-slate-600">Tùy chọn — VD #Công tác, #Du lịch</span>
                </span>
              </label>
              <div className="flex flex-1 min-w-0 items-center rounded-lg border border-border-strong bg-card focus-within:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500/15">
                <span className="pl-2.5 text-sm font-bold text-orange-700" aria-hidden="true">#</span>
                <input
                  id="import-default-tag"
                  type="text"
                  value={defaultTag}
                  maxLength={60}
                  autoComplete="off"
                  placeholder="Nhập tag áp cho file sắp tải lên..."
                  onChange={(e) => saveDefaultTag(e.target.value.replace(/[[\]]/g, ""), defaultTagMode)}
                  onBlur={() => saveDefaultTag(cleanTag(defaultTag), defaultTagMode)}
                  className="w-full min-w-0 bg-transparent px-1.5 py-2 text-sm text-foreground outline-none placeholder:text-slate-500"
                />
                {defaultTag && (
                  <button
                    type="button"
                    onClick={() => saveDefaultTag("", defaultTagMode)}
                    className="mr-1 rounded p-1 text-slate-600 hover:bg-slate-100 hover:text-rose-700 cursor-pointer"
                    aria-label="Xóa tag mặc định"
                    title="Xóa tag mặc định"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold shrink-0" role="radiogroup" aria-label="Cách áp tag mặc định">
                {([
                  ["empty", "Chỉ dòng trống"],
                  ["all", "Tất cả dòng"],
                ] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={defaultTagMode === mode}
                    onClick={() => saveDefaultTag(defaultTag, mode)}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                      defaultTagMode === mode ? "bg-white text-orange-800 font-bold shadow-2xs" : "text-slate-700 hover:text-foreground"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {recentTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-700">Bạn hay dùng:</span>
                {recentTags.slice(0, 10).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => saveDefaultTag(t, defaultTagMode)}
                    className={`rounded-md border px-1.5 py-0.5 text-xs font-medium cursor-pointer ${
                      cleanTag(defaultTag) === t
                        ? "border-orange-400 bg-orange-100 text-orange-900"
                        : "border-slate-300 bg-white text-slate-800 hover:border-orange-300 hover:bg-orange-50"
                    }`}
                  >
                    #{t}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Thông báo đã dừng thủ công */}
          {state.phase === "idle" && state.cancelledMessage && (
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 animate-scale-in text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Square size={15} className="text-amber-600 shrink-0 fill-amber-600" />
                <span className="font-medium min-w-0 break-words">{state.cancelledMessage}</span>
              </div>
            </div>
          )}

          <div
            id="import-dropzone"
            role="button"
            tabIndex={0}
            aria-label={`Chọn file sao kê để nhập (PDF, XLSX, XLS, CSV, tối đa ${MAX_MB}MB)`}
            onKeyDown={(e) => {
              // Bàn phím: Enter / Space mở hộp chọn file (trước đây chỉ dùng được bằng chuột)
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`relative group cursor-pointer rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-all duration-200 outline-none focus-visible:ring-4 focus-visible:ring-orange-300 focus-visible:border-orange-500 ${
              isDragging
                ? "border-orange-500 bg-orange-50/80 scale-[1.01] shadow-lg"
                : "border-slate-300 bg-white hover:border-orange-400 hover:bg-orange-50/30"
            }`}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={() => fileInputRef.current?.click()}
          >
            <div className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4 transition-all duration-200 ${
              isDragging
                ? "bg-orange-500 text-white shadow-md scale-110"
                : "bg-slate-100 text-slate-500 group-hover:bg-orange-100 group-hover:text-orange-600"
            }`}>
              <Upload size={24} />
            </div>
            <p className="text-base font-semibold text-foreground mb-1">
              Kéo thả file vào đây, hoặc{" "}
              <span className="text-orange-600 underline underline-offset-2 decoration-orange-300">click để chọn</span>
            </p>
            <p className="text-xs text-muted-foreground">
              PDF, XLSX, XLS, CSV — tối đa {MAX_MB}MB
            </p>
            <input
              ref={fileInputRef}
              id="import-file-input"
              type="file"
              accept={ACCEPTED}
              onChange={onFileChange}
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
            />
          </div>

          {/* Error message */}
          {state.phase === "error" && (
            <div className="flex items-start gap-3 p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 animate-scale-in">
              <AlertTriangle size={18} className="text-rose-500 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-semibold mb-0.5">Lỗi xử lý file</p>
                <p className="text-xs text-rose-700 break-words">{state.message}</p>
                {state.canRetry && (
                  <div className="flex flex-wrap gap-2 mt-2.5">
                    <button
                      type="button"
                      onClick={() => globalLastFile && processFile(globalLastFile)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Thử lại
                    </button>
                    {state.table && (
                      <button
                        type="button"
                        onClick={() => state.table && setGlobalState({ phase: "mapping", table: state.table })}
                        className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-800 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
                      >
                        Tự chỉ cột
                      </button>
                    )}
                    {selectedModel !== LOCAL_PARSER_MODEL && (
                      <button
                        type="button"
                        onClick={switchToLocalParser}
                        className="px-3 py-1.5 rounded-lg border border-rose-300 bg-white text-rose-800 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
                      >
                        Đọc trực tiếp, không dùng AI
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Supported formats ── */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {FORMAT_CHIPS.map((f) => (
              <div
                key={f.ext}
                className={`flex items-center gap-3 p-3.5 rounded-xl border transition-all hover-lift min-w-0 ${f.color}`}
              >
                <div className="shrink-0">{f.icon}</div>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-foreground">.{f.ext.toLowerCase()}</div>
                  <div className="text-xs text-muted-foreground break-words">{f.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* ── Analyzing state (với đồng hồ đếm thời gian, nút Đọc trực tiếp & nút Dừng phân tích) ── */}
      {(state.phase === "uploading" || state.phase === "analyzing") && (
        <div className="card p-8 sm:p-10 text-center animate-scale-in space-y-4">
          <div className="relative w-20 h-20 mx-auto">
            <div className="absolute inset-0 rounded-full border-[3px] border-transparent border-t-orange-500 border-r-amber-400 animate-spin" />
            <div className="absolute inset-0 flex items-center justify-center">
              <Brain size={28} className="text-orange-600" />
            </div>
          </div>

          <div>
            <h3 className="text-lg font-bold text-foreground mb-1">
              {state.phase === "uploading"
                ? "Đang tải lên…"
                : state.model === "local-parser"
                  ? "Đang đọc trực tiếp cấu trúc bảng sao kê…"
                  : "AI đang phân tích…"}
            </h3>
            <p className="text-sm font-medium text-slate-700 mb-1 break-all">📄 {state.filename}</p>
            <p className="text-xs text-muted-foreground">
              {state.phase === "analyzing"
                ? state.model === "local-parser"
                  ? "Bộ phân tích PDF nội bộ đang giải mã bảng và đối chiếu giao dịch trùng lặp…"
                  : `Gemini (${state.model}) đang đọc và trích xuất giao dịch. Tiến trình vẫn được giữ ngay cả khi bạn chuyển sang mục khác.`
                : "Đang gửi file đến máy chủ…"}
            </p>
          </div>

          {/* Thanh tiến độ & bộ đếm giây */}
          <div className="max-w-sm mx-auto space-y-2">
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/60">
              <div
                className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400 animate-pulse-soft transition-all duration-500"
                style={{ width: state.phase === "analyzing" ? "85%" : "40%" }}
              />
            </div>
            <div className="flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-600">
              <Clock size={13} className="text-orange-500" />
              <span>Thời gian đã chạy: {formatElapsed(elapsedSeconds)}</span>
            </div>
          </div>

          {/* Gợi ý khi chạy lâu (> 10 giây) */}
          {elapsedSeconds >= 10 && state.model !== "local-parser" && (
            <div className="max-w-md mx-auto p-3 rounded-xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs leading-relaxed animate-fade-in">
              💡 <strong>Mẹo xử lý tức thì:</strong> Nếu máy chủ AI đang phản hồi chậm, bạn có thể bấm nút <strong>⚡ Chuyển sang đọc trực tiếp (Không cần AI)</strong> bên dưới để bóc tách sao kê TPBank ngay lập tức trong &lt; 1 giây!
            </div>
          )}

          {/* Nhóm nút bấm hành động: Chuyển sang đọc trực tiếp & Dừng phân tích */}
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            {state.model !== "local-parser" && (
              <button
                id="btn-switch-local-parser"
                type="button"
                onClick={switchToLocalParser}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-bold text-xs transition-all cursor-pointer shadow-2xs active:scale-95"
              >
                <span>⚡ Chuyển sang đọc trực tiếp (Không cần AI)</span>
              </button>
            )}
            <button
              id="btn-stop-ai-import"
              type="button"
              onClick={stopAnalysis}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs transition-all cursor-pointer shadow-2xs active:scale-95"
            >
              <Square size={13} className="fill-rose-600 text-rose-600" />
              <span>Dừng phân tích</span>
            </button>
          </div>
        </div>
      )}

      {/* ── Tips ── */}
      {state.phase === "idle" && (
        <div className="card p-5 bg-amber-50/40 border-amber-200/50">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-7 h-7 rounded-lg bg-amber-100 flex items-center justify-center">
              <Lightbulb size={14} className="text-amber-600" />
            </div>
            <h3 className="text-sm font-bold text-foreground">Mẹo để AI hoạt động tốt nhất</h3>
          </div>
          <ul className="space-y-2">
            {[
              "Sao kê TPBank: Xuất bản PDF gốc từ Internet Banking (không phải scan)",
              "Excel: Đặt tên cột rõ ràng (Ngày, Số tiền, Mô tả, Loại)",
              "CSV: Dùng dấu phẩy hoặc chấm phẩy làm separator",
              `Tối đa ${MAX_MB}MB — Nếu file lớn hơn, hãy chia nhỏ theo tháng`,
            ].map((tip, i) => (
              <li key={i} className="flex items-start gap-2 text-sm text-muted-foreground">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 mt-1.5 shrink-0" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
