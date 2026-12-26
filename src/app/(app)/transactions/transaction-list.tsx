"use client";



import { EmptyState } from "@/components/ui/empty-state";
import { parseSearchAmount, toCents, fromCents, subMoney } from "@/lib/money";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { StyledSelect } from "@/components/ui/select";
import {
 AlertDialog,
 AlertDialogContent,
 AlertDialogHeader,
 AlertDialogTitle,
 AlertDialogDescription,
 AlertDialogFooter,
 AlertDialogAction,
 AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import {
 formatCurrency,
 formatCurrencyCompact,
 formatDate,
 formatTime,
 formatDayHeader,
 getVNDateParts,
 toDate,
} from "@/lib/utils";
import { isRealFlow, isTransfer } from "@/lib/finance";
import { deleteTransaction, deleteTransactions } from "@/actions/transactions";
import { BulkActionBar } from "@/components/ui/bulk-action-bar";
import {
  Search,
  ArrowUpRight,
  ArrowDownLeft,
  Edit2,
  Trash2,
  Plus,
  X,
  CreditCard,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  TrendingDown,
  TrendingUp,
  Clock,
  LayoutList,
  Table as TableIcon,
  Tag,
  Paperclip,
} from "lucide-react";
import { WalletBadge } from "@/components/ui/wallet-badge";
import { EvidenceModal } from "@/components/ui/evidence-modal";
import { evidenceViewPath } from "@/lib/evidence";
import { toastDeleted } from "@/lib/undo-toast";
import { runningBalances } from "@/lib/running-balance";
import { BulkEditControls } from "./bulk-edit-controls";
import {
  readTxListFilters,
  rememberTxListUrl,
  writeTxListFilters,
  type TxSort,
  type TxTypeFilter,
  type TxView,
} from "@/lib/tx-list-url";
import { isDebtCategory, extractDebtPerson } from "@/lib/debt-sync";
import { parseTransactionNote } from "@/lib/constants";
import { FitAmount } from "@/components/ui/fit-amount";

interface Category {
 isHidden?: boolean;
 id: string;
 name: string;
 type: string;
 color: string;
 icon: string | null;
}

interface Wallet {
  id: string;
  name: string;
  bankName?: string | null;
  accountNumber?: string | null;
  balance?: number | string | null;
  color?: string | null;
  icon?: string | null;
  txCount?: number;
}

interface TransactionItem {
 id: string;
 amount: string | number | { toString: () => string };
 type: "INCOME" | "EXPENSE";
 note?: string | null;
 description?: string | null;
 recordedAt: any;
 categoryId: string;
 category: Category;
 walletId?: string | null;
 wallet?: Wallet | null;
 hasEvidence?: boolean;
 labels?: { id: string; name: string; color: string }[];
}

interface Props {
  initialTransactions: TransactionItem[];
  categories: Category[];
  wallets?: Wallet[];
  initialMonth?: number | "ALL";
  initialYear?: number | "ALL";
  initialWallet?: string;
  /** Số dư đầu kỳ / cuối kỳ theo phạm vi ví (tính bằng SQL trên server, cùng công thức với /wallets) */
  scopeBalances?: { opening: number; closing: number; creditDebt: number; scopeKind: string } | null;
  labelNames?: string[];
}

export function TransactionList({
  initialTransactions,
  categories,
  wallets = [],
  initialMonth,
  initialYear,
  initialWallet = "ALL",
  scopeBalances = null,
  labelNames = [],
}: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Bộ lọc khởi tạo từ URL và ghi ngược lại URL (xem effect bên dưới)
  const [initialFilters] = useState(() => readTxListFilters(searchParams ?? new URLSearchParams()));
  const [search, setSearch] = useState(initialFilters.q);
  const [selectedType, setSelectedType] = useState<TxTypeFilter>(initialFilters.type);
  const [selectedCategory, setSelectedCategory] = useState<string>(initialFilters.cat);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [isDeletingSingle, setIsDeletingSingle] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedEvidence, setSelectedEvidence] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const openEvidence = (tx: TransactionItem) => {
    setSelectedEvidence({
      url: evidenceViewPath(tx.id),
      title: tx.note || tx.description || "Bằng chứng giao dịch",
      subtitle: `${tx.type === "INCOME" ? "+" : "-"}${formatCurrency(Number(tx.amount))} • ${formatDate(tx.recordedAt)}`,
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectGroup = (items: TransactionItem[]) => {
    const itemIds = items.map((i) => i.id);
    const allSelected = itemIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        itemIds.forEach((id) => next.delete(id));
      } else {
        itemIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };



  // Time & Wallet filters are controlled uniformly from the Sidebar URL params
  const now = new Date();
  const currentMonthNum = now.getMonth() + 1;
  const currentYearNum = now.getFullYear();

  const selectedMonth = initialMonth !== undefined ? initialMonth : currentMonthNum;
  const selectedYear = initialYear !== undefined ? initialYear : currentYearNum;
  const selectedWallet = initialWallet || "ALL";

  // Sorting
  const [sortOption, setSortOption] = useState<TxSort>(initialFilters.sort);

  // View Mode: Grouped by day vs Flat Table
  const [viewMode, setViewMode] = useState<TxView>(initialFilters.view);

  // Pagination
  const [page, setPage] = useState(initialFilters.page);

  // replaceState chỉ đổi URL, không tải lại dữ liệu từ server
  useEffect(() => {
    const timer = setTimeout(() => {
      const qs = writeTxListFilters(window.location.search, {
        q: search,
        type: selectedType,
        cat: selectedCategory,
        sort: sortOption,
        view: viewMode,
        page,
      });
      const url = qs ? `${pathname}?${qs}` : pathname;
      if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
      rememberTxListUrl(url);
    }, 250);
    return () => clearTimeout(timer);
  }, [pathname, search, selectedType, selectedCategory, sortOption, viewMode, page]);
  const pageSize = viewMode === "grouped" ? 7 : 15; // 7 days per page in grouped view, 15 items in table view

  // Filtered & Sorted Transactions
  const filtered = useMemo(() => {
    return initialTransactions
      .filter((tx) => {
        // Account / Wallet filter
        if (selectedWallet !== "ALL") {
          if (selectedWallet === "UNASSIGNED") {
            if (tx.walletId) return false;
          } else {
            if (tx.walletId !== selectedWallet) return false;
          }
        }

        // Type filter
        if (selectedType !== "ALL" && tx.type !== selectedType) return false;

        // Category filter
        if (selectedCategory !== "ALL" && tx.categoryId !== selectedCategory) return false;

        // Search filter (note, description, category name, amount)
        if (search.trim() !== "") {
          const q = search.toLowerCase();
          const desc = (tx.note || tx.description || "").toLowerCase();
          const cat = (tx.category?.name || "").toLowerCase();
          const amtStr = String(Number(tx.amount));
          // Số tiền: hiểu "50.000", "50k", "1,5tr"… (trước đây chỉ khớp chuỗi số thô như "50000")
          const searchAmount = parseSearchAmount(search);
          const digitsOnly = q.replace(/[.,\s]/g, "");
          const amountMatch =
            (searchAmount !== null && Number(tx.amount) === searchAmount) ||
            (/^\d+$/.test(digitsOnly) && amtStr.includes(digitsOnly));
          const labelMatch = tx.labels?.some((l) => `#${l.name}`.toLowerCase().includes(q));
          if (!desc.includes(q) && !cat.includes(q) && !amountMatch && !labelMatch) return false;
        }

        // Time / Month filters (driven by Sidebar — chuẩn hóa theo múi giờ Việt Nam UTC+7)
        const { year: txYear, month: txMonth } = getVNDateParts(tx.recordedAt);
        if (selectedMonth !== "ALL") {
          if (txMonth !== selectedMonth) return false;
        }
        if (selectedYear !== "ALL") {
          if (txYear !== selectedYear) return false;
        }

        return true;
      })
      .sort((a, b) => {
        const dateA = toDate(a.recordedAt).getTime();
        const dateB = toDate(b.recordedAt).getTime();
        const amtA = Number(a.amount);
        const amtB = Number(b.amount);

        switch (sortOption) {
          case "date-asc":
            return dateA - dateB;
          case "amount-desc":
            return amtB - amtA;
          case "amount-asc":
            return amtA - amtB;
          case "date-desc":
          default:
            return dateB - dateA;
        }
      });
  }, [
    initialTransactions,
    selectedWallet,
    selectedType,
    selectedCategory,
    search,
    selectedMonth,
    selectedYear,
    sortOption,
  ]);

  // Số dư ngay sau từng giao dịch: chỉ có nghĩa khi xem một ví tiền
  const balances = useMemo(() => {
    if (!scopeBalances || !["BANK", "CASH"].includes(scopeBalances.scopeKind)) return null;
    return runningBalances(initialTransactions.filter((t) => t.walletId === selectedWallet), scopeBalances.closing);
  }, [initialTransactions, scopeBalances, selectedWallet]);
  const balanceAfter = (tx: TransactionItem) => {
    const value = balances?.get(tx.id);
    return value === undefined ? null : (
      <span className="block text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">Số dư {formatCurrency(value)}</span>
    );
  };

  const labelChips = (tx: TransactionItem) =>
    tx.labels?.map((l) => (
      <button
        key={l.id}
        type="button"
        onClick={() => setSearch(`#${l.name}`)}
        title={`Lọc theo nhãn "${l.name}"`}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border bg-card text-foreground cursor-pointer hover:bg-muted"
        style={{ borderColor: l.color }}
      >
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: l.color }} aria-hidden="true" />#{l.name}
      </button>
    ));

  const toggleSelectAllFiltered = () => {
    if (selectedIds.size === filtered.length && filtered.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((t) => t.id)));
    }
  };


 // Mặc định chỉ cộng thu/chi thật (khớp Dashboard / Báo cáo). Khi tự lọc danh mục hoặc tìm kiếm thì cộng đúng những gì đang hiện.
 const countsInTotals = useMemo(() => {
  const allWallets = !selectedWallet || selectedWallet === "ALL";
  const q = search.toLowerCase();
  const searchingTransfer = q.includes("chuyển") || q.includes("transfer");
  const onlyRealFlow = selectedCategory === "ALL" && search.trim() === "";
  return (tx: TransactionItem) => {
   if (allWallets && !searchingTransfer && isTransfer(tx)) return false;
   return !onlyRealFlow || isRealFlow(tx, tx.category?.type, { includeTransfers: !allWallets });
  };
 }, [selectedWallet, selectedCategory, search]);

 // Overall Financial Summary for current filter (with automatic previous month carry-over)
 // Mọi phép cộng dồn tính bằng xu (số nguyên) để không lệch do dấu phẩy động.
 const summary = useMemo(() => {
  let incomeC = 0;
  let expenseC = 0;
  const daysWithExpense = new Set<string>();

  const isAllWallets = !selectedWallet || selectedWallet === "ALL";

  filtered.forEach((tx) => {
    if (!countsInTotals(tx)) return;

    const amt = toCents(String(tx.amount));
    const { year: y, month: m, day } = getVNDateParts(tx.recordedAt);
    const dayKey = `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

    if (tx.type === "INCOME") {
      incomeC += amt;
    } else {
      expenseC += amt;
      daysWithExpense.add(dayKey);
    }
  });

  const income = fromCents(incomeC);
  const expense = fromCents(expenseC);
  const net = fromCents(incomeC - expenseC);

  // Thu/chi kỳ trước (để so sánh) — theo ví đang chọn, bỏ chuyển khoản nội bộ khi xem tất cả ví
  let prevIncomeC = 0;
  let prevExpenseC = 0;

  const hasSpecificYear = typeof selectedYear === "number";
  const hasSpecificMonth = typeof selectedMonth === "number";

  const prevMonthNum = hasSpecificMonth
    ? selectedMonth === 1
      ? 12
      : selectedMonth - 1
    : null;
  const prevYearNum = hasSpecificYear
    ? hasSpecificMonth
      ? selectedMonth === 1
        ? selectedYear - 1
        : selectedYear
      : selectedYear - 1
    : null;

  if (hasSpecificYear && prevYearNum !== null) {
    initialTransactions.forEach((tx) => {
      if (selectedWallet !== "ALL") {
        if (selectedWallet === "UNASSIGNED") {
          if (tx.walletId) return;
        } else if (tx.walletId !== selectedWallet) {
          return;
        }
      }
      if (!isRealFlow(tx, tx.category?.type, { includeTransfers: !isAllWallets })) return;
      const { year: txY, month: txM } = getVNDateParts(tx.recordedAt);
      const isInPrevPeriod = hasSpecificMonth
        ? txY === prevYearNum && txM === prevMonthNum
        : txY === prevYearNum;
      if (!isInPrevPeriod) return;
      if (tx.type === "INCOME") prevIncomeC += toCents(String(tx.amount));
      else prevExpenseC += toCents(String(tx.amount));
    });
  }

  // Số dư đầu kỳ / cuối kỳ do server tính bằng cùng công thức với /wallets:
  // chỉ tài khoản BANK + CASH khi xem tất cả; dư nợ thẻ tín dụng và giao dịch chưa gán ví tách riêng.
  // Không phụ thuộc bộ lọc phụ (loại / danh mục / tìm kiếm) nên luôn khớp với số dư thật của ví.
  const openingCumulativeBalance = scopeBalances?.opening ?? 0;
  const closingCumulativeBalance = scopeBalances?.closing ?? 0;
  const balanceChange = subMoney(closingCumulativeBalance, openingCumulativeBalance);
  const creditDebt = scopeBalances?.creditDebt ?? 0;
  const balanceLabel =
    scopeBalances?.scopeKind === "CREDIT"
      ? "Số dư thẻ"
      : scopeBalances?.scopeKind === "UNASSIGNED"
      ? "Chưa gán ví"
      : "Số dư tài khoản";

  const prevNet = fromCents(prevIncomeC - prevExpenseC);

 const prevLabel = hasSpecificMonth
   ? `T${prevMonthNum}`
   : hasSpecificYear
   ? `Năm ${prevYearNum}`
   : "Kỳ trước";
 const currLabel = hasSpecificMonth
   ? `T${selectedMonth}`
   : hasSpecificYear
   ? `Năm ${selectedYear}`
   : "Kỳ này";

 const activeDaysCount = daysWithExpense.size || 1;
 const dailyAvgExpense = expense / activeDaysCount;

 return {
 income,
 expense,
 net,
 prevNet,
 openingCumulativeBalance,
 closingCumulativeBalance,
 balanceChange,
 balanceLabel,
 creditDebt,
 prevLabel,
 currLabel,
 activeDaysCount,
 dailyAvgExpense,
 };
 }, [
   filtered,
   initialTransactions,
   scopeBalances,
   selectedWallet,
   countsInTotals,
   selectedMonth,
   selectedYear,
 ]);

 // Group transactions by date
 interface DayGroup {
 dateKey: string;
 dateObj: Date;
 dayHeader: { title: string; subtitle: string; isToday: boolean };
 totalExpense: number;
 totalIncome: number;
 netDay: number;
 items: TransactionItem[];
 }

 const groupedDays = useMemo<DayGroup[]>(() => {
 const map = new Map<string, DayGroup>();

 filtered.forEach((tx) => {
 const d = toDate(tx.recordedAt);
 const vn = getVNDateParts(tx.recordedAt);
 const dateKey = `${vn.year}-${String(vn.month).padStart(2, "0")}-${String(vn.day).padStart(2, "0")}`;

 if (!map.has(dateKey)) {
 map.set(dateKey, {
 dateKey,
 dateObj: d,
 dayHeader: formatDayHeader(d),
 totalExpense: 0,
 totalIncome: 0,
 netDay: 0,
 items: [],
 });
 }

 const group = map.get(dateKey)!;
 const amt = Number(tx.amount);
 // Tổng ngày theo cùng quy tắc với KPI đầu trang: không cộng khoản không phải thu / chi thật
 if (!countsInTotals(tx)) {
 // chỉ hiển thị, không cộng
 } else if (tx.type === "INCOME") {
 group.totalIncome += amt;
 } else {
 group.totalExpense += amt;
 }
 group.netDay = group.totalIncome - group.totalExpense;
 group.items.push(tx);
 });

 // Sort day groups based on sortOption
 return Array.from(map.values()).sort((a, b) => {
 if (sortOption === "date-asc") {
 return a.dateObj.getTime() - b.dateObj.getTime();
 }
 return b.dateObj.getTime() - a.dateObj.getTime();
 });
 }, [filtered, sortOption, countsInTotals]);

 // Pagination calculations
 const totalPages =
 viewMode === "grouped"
 ? Math.ceil(groupedDays.length / pageSize) || 1
 : Math.ceil(filtered.length / pageSize) || 1;
 // Kẹp trang hiện tại khi bộ lọc làm giảm số trang (tránh "Trang 3 / 1" với danh sách trống)
 const currentPage = Math.min(page, totalPages);

 const paginatedDays = useMemo(() => {
 return groupedDays.slice((currentPage - 1) * pageSize, currentPage * pageSize);
 }, [groupedDays, currentPage, pageSize]);

 const paginatedFlat = useMemo(() => {
 return filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
 }, [filtered, currentPage, pageSize]);

 return (
 <div className="space-y-6">
 {/* ─── 1. TOP SUMMARY KPI CARDS ────────────────────────────────── */}
 <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 md:gap-4">
        {/* Thu nhập */}
        <div className="card p-4 sm:p-5 flex flex-col justify-between min-w-0 overflow-hidden border-emerald-500/20 bg-emerald-500/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="min-w-0 text-xs font-bold uppercase tracking-wider text-emerald-700">
              Tổng thu nhập
            </span>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center shrink-0 text-emerald-600 shadow-2xs">
              <TrendingUp size={18} />
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xl sm:text-2xl xl:text-3xl font-black text-emerald-700 min-w-0 tabular-nums tracking-tight">
              <FitAmount>+{formatCurrency(summary.income)}</FitAmount>
            </p>
            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
              {filtered.filter((t) => t.type === "INCOME").length} giao dịch thu
            </p>
          </div>
        </div>

        {/* Chi tiêu */}
        <div className="card p-4 sm:p-5 flex flex-col justify-between min-w-0 overflow-hidden border-rose-500/20 bg-rose-500/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="min-w-0 text-xs font-bold uppercase tracking-wider text-rose-700">
              Tổng chi tiêu
            </span>
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 flex items-center justify-center shrink-0 text-rose-600 shadow-2xs">
              <TrendingDown size={18} />
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xl sm:text-2xl xl:text-3xl font-black text-rose-700 min-w-0 tabular-nums tracking-tight">
              <FitAmount>-{formatCurrency(summary.expense)}</FitAmount>
            </p>
            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
              {filtered.filter((t) => t.type === "EXPENSE").length} giao dịch chi
            </p>
          </div>
        </div>

        {/* Số dư lũy kế (Đầu kỳ + Ròng kỳ này) */}
        <div className="card p-4 sm:p-5 flex flex-col justify-between min-w-0 overflow-hidden border-amber-500/20 bg-amber-500/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="min-w-0 text-xs font-bold uppercase tracking-wider text-amber-700">
              {summary.balanceLabel} ({summary.currLabel})
            </span>
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 flex items-center justify-center shrink-0 text-amber-600 shadow-2xs">
              <CreditCard size={18} />
            </div>
          </div>
          <div className="mt-3">
            <p
              className={`text-xl sm:text-2xl xl:text-3xl font-black min-w-0 tabular-nums tracking-tight ${
                summary.closingCumulativeBalance >= 0 ? "text-amber-700" : "text-rose-700"
              }`}
            >
              <FitAmount>
                {summary.closingCumulativeBalance > 0 ? "+" : ""}
                {formatCurrency(summary.closingCumulativeBalance)}
              </FitAmount>
            </p>
            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1 break-words">
              Đầu kỳ: {summary.openingCumulativeBalance >= 0 ? "+" : "-"}{formatCurrencyCompact(Math.abs(summary.openingCumulativeBalance))} · Trong kỳ: {summary.balanceChange >= 0 ? "+" : "-"}{formatCurrencyCompact(Math.abs(summary.balanceChange))}
            </p>
            {summary.creditDebt > 0 && (
              <p className="text-xs text-indigo-700 font-semibold mt-0.5 break-words">
                Dư nợ thẻ tín dụng (tính riêng): {formatCurrencyCompact(summary.creditDebt)}
              </p>
            )}
          </div>
        </div>

        {/* TB Chi tiêu / Ngày */}
        <div className="card p-4 sm:p-5 flex flex-col justify-between min-w-0 overflow-hidden border-primary/20 bg-primary/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="min-w-0 text-xs font-bold uppercase tracking-wider text-primary">
              TB Chi tiêu / Ngày
            </span>
            <div className="w-9 h-9 rounded-xl bg-primary/15 flex items-center justify-center shrink-0 text-primary shadow-2xs">
              <Clock size={18} />
            </div>
          </div>
          <div className="mt-3">
            <p className="text-xl sm:text-2xl xl:text-3xl font-black text-primary min-w-0 tabular-nums tracking-tight">
              <FitAmount>{formatCurrency(summary.dailyAvgExpense)}</FitAmount>
            </p>
            <p className="text-xs sm:text-sm text-slate-600 font-medium mt-1">
              Tính trên {summary.activeDaysCount} ngày có chi tiêu
            </p>
          </div>
        </div>
 </div>

      {/* ─── 2. TABLE CONTROLS ─────────────────── */}
      <div className="card p-4 border-border/80 shadow-xs bg-card">
        {/* Search, Type, Category, Sort, and View Mode */}
        <div className="flex flex-wrap items-center gap-2.5">
 {/* Search Bar */}
 <div className="relative flex-1 min-w-[200px]">
 <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
 <input
 type="search"
 aria-label="Tìm giao dịch theo ghi chú, danh mục hoặc số tiền"
 placeholder="Tìm theo ghi chú, tên danh mục hoặc số tiền (VD: 50.000, 50k)..."
 value={search}
 onChange={(e) => {
 setSearch(e.target.value);
 setPage(1);
 }}
 className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-sm outline-none focus:border-primary text-slate-900 placeholder:text-slate-500"
 />
 {search && (
 <button
 type="button"
 onClick={() => setSearch("")}
 aria-label="Xóa tìm kiếm"
 className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted-foreground hover:text-foreground cursor-pointer"
 >
 <X size={14} />
 </button>
 )}
 </div>

 {/* Type Toggle */}
 <div className="flex items-center gap-1 bg-elevated p-1 rounded-lg border border-border shrink-0">
 {[
 { key: "ALL", label: "Tất cả" },
 { key: "EXPENSE", label: "Chi tiêu" },
 { key: "INCOME", label: "Thu nhập" },
 ].map((item) => (
 <button
 key={item.key}
 onClick={() => {
 setSelectedType(item.key as any);
 setPage(1);
 }}
 className={`px-2.5 py-1 text-xs font-bold rounded-md transition-colors cursor-pointer ${
 selectedType === item.key
 ? item.key === "EXPENSE"
 ? "bg-rose-500 text-white shadow-xs"
 : item.key === "INCOME"
 ? "bg-emerald-600 text-white shadow-xs"
 : "bg-background text-foreground shadow-xs"
 : "text-muted-foreground hover:text-foreground"
 }`}
 >
 {item.label}
 </button>
 ))}
 </div>

 {/* Category Filter */}
 <div className="w-full sm:w-auto shrink-0">
 <StyledSelect
 value={selectedCategory}
 onChange={(val) => {
 setSelectedCategory(val);
 setPage(1);
 }}
 options={[
 { value: "ALL", label: "-- Tất cả danh mục --" },
 ...categories.map((c) => ({
 value: c.id,
 label: `${c.icon || "📂"} ${c.name} (${c.type === "INCOME" ? "Thu" : "Chi"})`,
 })),
 ]}
 className="w-full sm:w-56"
 />
 </div>

 {/* Sorting Dropdown */}
 <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
 <span className="text-xs text-muted-foreground flex items-center gap-1 shrink-0 whitespace-nowrap">
 <ArrowUpDown size={13} /> Sắp xếp:
 </span>
 <StyledSelect
 value={sortOption}
 onChange={(val) => {
 const next = val as TxSort;
 setSortOption(next);
 // Sắp theo số tiền cần danh sách phẳng: nhóm theo ngày sẽ luôn giữ thứ tự ngày
 if (next.startsWith("amount")) setViewMode("table");
 setPage(1);
 }}
 options={[
 { value: "date-desc", label: "Ngày: Mới nhất trước" },
 { value: "date-asc", label: "Ngày: Cũ nhất trước" },
 { value: "amount-desc", label: "Số tiền: Lớn nhất trước" },
 { value: "amount-asc", label: "Số tiền: Nhỏ nhất trước" },
 ]}
 className="flex-1 sm:flex-none w-full sm:w-44"
 />
 </div>

 {/* View Mode Toggle: Grouped vs Table */}
 <div className="flex items-center gap-1 bg-elevated p-1 rounded-lg border border-border shrink-0">
 <button
 onClick={() => {
 setViewMode("grouped");
 if (sortOption.startsWith("amount")) setSortOption("date-desc");
 setPage(1);
 }}
 title="Xem nhóm theo ngày & tổng tiền ngày"
 className={`p-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
 viewMode === "grouped"
 ? "bg-primary text-primary-foreground shadow-xs"
 : "text-muted-foreground hover:text-foreground"
 }`}
 >
 <LayoutList size={14} />
 <span className="hidden sm:inline">Theo ngày</span>
 </button>
 <button
 onClick={() => {
 setViewMode("table");
 setPage(1);
 }}
 title="Xem danh sách dạng bảng"
 className={`p-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
 viewMode === "table"
 ? "bg-primary text-primary-foreground shadow-xs"
 : "text-muted-foreground hover:text-foreground"
 }`}
 >
 <TableIcon size={14} />
 <span className="hidden sm:inline">Dạng bảng</span>
 </button>
 </div>
 </div>
 </div>

 {/* ─── 3. TRANSACTIONS CONTENT ─────────────────────────────────── */}
 {filtered.length === 0 ? (
 <EmptyState
 icon="🔍"
 title="Không tìm thấy giao dịch nào"
 description={`Không có giao dịch nào trong ${selectedMonth === "ALL" ? (selectedYear === "ALL" ? "toàn bộ thời gian" : `năm ${selectedYear}`) : `tháng ${selectedMonth}/${selectedYear}`} khớp với bộ lọc hoặc từ khóa hiện tại.`}
 action={
 <div className="flex flex-wrap items-center justify-center gap-3">
 <button
 type="button"
 onClick={() => {
 setSearch("");
 setSelectedType("ALL");
 setSelectedCategory("ALL");
 if (typeof document !== "undefined") {
 document.cookie = "ownwallet_selected_wallet=; path=/; max-age=0";
 }
 const params = new URLSearchParams(searchParams ? searchParams.toString() : "");
 params.delete("wallet");
 router.push(`${pathname}?${params.toString()}`);
 }}
 className="px-3.5 py-2 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-elevated cursor-pointer"
 >
 Xóa bộ lọc (tìm kiếm, loại, danh mục, ví)
 </button>
 <button
 type="button"
 onClick={() => {
 // Bộ lọc tháng nằm ở thanh bên — nút này đưa về tháng hiện tại
 const params = new URLSearchParams(searchParams ? searchParams.toString() : "");
 params.delete("month");
 params.delete("year");
 router.push(`${pathname}?${params.toString()}`);
 }}
 className="px-3.5 py-2 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-elevated cursor-pointer"
 >
 Về tháng này
 </button>
 <Link href="/transactions/new" className="btn-primary py-2 px-3.5 text-xs inline-flex items-center gap-1.5">
 <Plus size={14} /> Thêm giao dịch mới
 </Link>
 </div>
 }
 />
 ) : viewMode === "grouped" ? (
 /* ─── VIEW 1: GROUPED BY DAY WITH DAILY TOTALS ────────────── */
 <div className="space-y-4">
 {paginatedDays.map((group) => (
 <div
 key={group.dateKey}
 className="card p-0 overflow-hidden border border-border/90 shadow-xs hover:border-primary/40 transition-colors"
 >
 {/* Day Header with Daily Spending & Income Total */}
 <div className="px-4 py-3 bg-slate-50/90 border-b border-border/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
 {/* Left: Date info */}
 <div className="flex items-center gap-2.5 min-w-0">
 <input
 type="checkbox"
 className="w-4 h-4 rounded border-border-strong text-primary focus:ring-primary/30 cursor-pointer accent-primary shrink-0"
 checked={group.items.length > 0 && group.items.every((i) => selectedIds.has(i.id))}
 onChange={() => toggleSelectGroup(group.items)}
 title="Chọn tất cả giao dịch trong ngày này"
 />
 <div
 className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 text-xs font-bold ${
 group.dayHeader.isToday
 ? "bg-primary text-primary-foreground ring-2 ring-primary/30"
 : "bg-slate-200 text-foreground"
 }`}
 >
 {group.dateObj.getDate()}
 </div>
 <div className="min-w-0">
 <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
 <span className="text-sm font-bold text-foreground">
 {group.dayHeader.title}
 </span>
 {group.dayHeader.isToday && (
 <span className="text-[10px] uppercase font-extrabold px-1.5 py-0.5 rounded bg-primary/20 text-primary">
 Hôm nay
 </span>
 )}
 <span className="text-xs text-muted-foreground font-medium">
 {group.dayHeader.subtitle}
 </span>
 </div>
 <p className="text-[11px] text-muted-foreground">
 {group.items.length} giao dịch trong ngày
 </p>
 </div>
 </div>

 {/* Right: Daily Totals (Highlighted) */}
 <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-4 self-end sm:self-center">
 {/* Daily Expense Total */}
 {group.totalExpense > 0 && (
 <div className="text-right">
 <span className="text-[10px] uppercase font-bold text-muted-foreground block">
 Tổng tiền chi trong ngày
 </span>
 <span className="text-sm md:text-base font-extrabold text-rose-600 tabular-nums whitespace-nowrap">
 -{formatCurrency(group.totalExpense)}
 </span>
 </div>
 )}

 {/* Daily Income Total */}
 {group.totalIncome > 0 && (
 <div className="text-right">
 <span className="text-[10px] uppercase font-bold text-muted-foreground block">
 Tổng tiền thu trong ngày
 </span>
 <span className="text-sm md:text-base font-extrabold text-emerald-600 tabular-nums whitespace-nowrap">
 +{formatCurrency(group.totalIncome)}
 </span>
 </div>
 )}
 </div>
 </div>

 {/* Transactions in this Day */}
 <div className="divide-y divide-border/60">
 {group.items.map((tx) => (
 <div
 key={tx.id}
 className={`p-3.5 sm:px-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-3 gap-y-2 transition-colors group ${
 selectedIds.has(tx.id) ? "bg-primary/5 hover:bg-primary/10" : "hover:bg-slate-50/70"
 }`}
 >
 {/* Left: Checkbox + Icon + Description + Category + Time */}
 <div className="flex items-center gap-3 min-w-0 flex-1 basis-[220px] sm:basis-auto">
 <input
 type="checkbox"
 className="w-4 h-4 rounded border-border-strong text-primary focus:ring-primary/30 cursor-pointer accent-primary shrink-0"
 checked={selectedIds.has(tx.id)}
 onChange={() => toggleSelectOne(tx.id)}
 title="Chọn giao dịch này"
 />
 <div
 className="w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 border border-border/60"
 style={{ backgroundColor: `${tx.category?.color || "#ea580c"}18` }}
 >
 {tx.category?.icon ?? "💳"}
 </div>

 {/* Info */}
 <div className="min-w-0 flex-1">
 <div className="flex items-center gap-2">
 <p className="font-bold text-sm text-foreground truncate">
 {parseTransactionNote(tx.note || tx.description, tx.category?.name).description || tx.category?.name || "Giao dịch"}
 </p>
 {/* Type indicator badge */}
 <span
 className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
 tx.type === "INCOME"
 ? "bg-emerald-100 text-emerald-800 "
 : "bg-rose-100 text-rose-800 "
 }`}
 >
 {tx.type === "INCOME" ? "Thu nhập" : "Chi tiêu"}
 </span>
 </div>

                      <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground flex-wrap">
                        {/* Category Tag */}
                        <span
                          className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full text-[11px]"
                          style={{
                            backgroundColor: `${tx.category?.color || "#ea580c"}15`,
                            color: tx.category?.color || "#ea580c",
                            border: `1px solid ${tx.category?.color || "#ea580c"}30`,
                          }}
                        >
                          <Tag size={10} />
                          {tx.category?.name}
                        </span>

                        {/* Detected Detailed Tag */}
                        {(() => {
                          const detectedTag = parseTransactionNote(tx.note || tx.description, tx.category?.name).tag;
                          if (!detectedTag) return null;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSearch(detectedTag);
                              }}
                              className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition-colors cursor-pointer"
                              title={`Lọc theo tag "${detectedTag}"`}
                            >
                              <Tag size={10} className="text-primary" />
                              #{detectedTag}
                            </button>
                          );
                        })()}

                        {/* Debt Person Badge */}
                        {(() => {
                          const isDebt = isDebtCategory(tx.category);
                          const { person } = extractDebtPerson(tx.note || tx.description);
                          const isSynced = (tx.note || tx.description)?.includes("[Đã vào sổ nợ]");
                          if (!isDebt) return null;
                          return (
                            <>
                              {person && (
                                <>
                                  <span>•</span>
                                  <span className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full text-[11px] bg-amber-500/10 text-amber-600 border border-amber-500/25">
                                    👤 {person}
                                  </span>
                                </>
                              )}
                              {isSynced && (
                                <>
                                  <span>•</span>
                                  <span className="inline-flex items-center gap-1 font-medium px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                                    📖 Đã vào sổ nợ
                                  </span>
                                </>
                              )}
                            </>
                          );
                        })()}

                        {labelChips(tx)}

                        {/* Wallet Badge */}
                        {tx.wallet && (
                          <>
                            <span>•</span>
                            <WalletBadge
                              wallet={tx.wallet}
                              size="sm"
                            />
                          </>
                        )}

                        <span>•</span>

                        {/* Time */}
                        <span className="flex items-center gap-1 text-[11px]">
                          <Clock size={11} />
                          {formatTime(tx.recordedAt)}
                        </span>

                        {/* Evidence Badge */}
                        {tx.hasEvidence && (
                          <>
                            <span>•</span>
                            <button
                              type="button"
                              onClick={() => openEvidence(tx)}
                              className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full text-[11px] bg-primary/10 text-primary hover:bg-primary/20 border border-primary/25 transition-colors cursor-pointer"
                              title="Bấm để xem ảnh bằng chứng / hóa đơn"
                            >
                              <Paperclip size={11} />
                              <span>Hóa đơn / Ảnh</span>
                            </button>
                          </>
                        )}
                      </div>
 </div>
 </div>

 {/* Right: Amount & Actions */}
 <div className="flex items-center gap-3 shrink-0 ml-auto">
 {/* Amount */}
 <div className="text-right">
 <span
 className={`text-sm md:text-base font-extrabold tabular-nums whitespace-nowrap ${
 tx.type === "INCOME" ? "text-emerald-600" : "text-rose-600"
 }`}
 >
 {tx.type === "INCOME" ? "+" : "-"}
 {formatCurrency(Number(tx.amount))}
 </span>
 {balanceAfter(tx)}
 </div>

 {/* Edit / Delete Buttons */}
 <div className="flex items-center gap-1">
 <Link
 href={`/transactions/${tx.id}/edit`}
 title="Chỉnh sửa giao dịch"
 className="p-2.5 sm:p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-elevated transition-colors"
 >
 <Edit2 size={14} />
 </Link>
 <button
 onClick={() =>
 setDeleteTarget({
 id: tx.id,
 name: tx.note || tx.description || tx.category?.name || "giao dịch",
 })
 }
 title="Xóa giao dịch"
 className="p-2.5 sm:p-1.5 rounded-md text-muted-foreground hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
 >
 <Trash2 size={14} />
 </button>
 </div>
 </div>
 </div>
 ))}
 </div>
 </div>
 ))}
 </div>
  ) : (
  /* ─── VIEW 2: FLAT TABLE VIEW ──────────────────────────────── */
  <div className="bg-card border border-border rounded-xl overflow-hidden shadow-xs">
   <div className="overflow-x-auto">
   <div className="min-w-[780px]">
    {/* Table Header */}
    <div className="grid grid-cols-12 px-4 py-3 border-b border-border bg-slate-50 text-xs font-bold text-muted-foreground uppercase tracking-wider items-center">
      <div className="col-span-1 flex items-center">
        <input
          type="checkbox"
          className="w-4 h-4 rounded border-border-strong text-primary focus:ring-primary/30 cursor-pointer accent-primary"
          checked={filtered.length > 0 && filtered.every((t) => selectedIds.has(t.id))}
          onChange={toggleSelectAllFiltered}
          title="Chọn tất cả giao dịch"
        />
      </div>
      <span className="col-span-3">Giao dịch / Ghi chú</span>
      <span className="col-span-3">Danh mục</span>
      <span className="col-span-2">Ngày & Giờ</span>
      <span className="col-span-3 text-right">Số tiền & Thao tác</span>
    </div>

    {/* Table Rows */}
    <div className="divide-y divide-border/70">
      {paginatedFlat.map((tx) => (
        <div
          key={tx.id}
          className={`grid grid-cols-12 px-4 py-3.5 items-center transition-colors group text-sm ${
            selectedIds.has(tx.id) ? "bg-primary/5 hover:bg-primary/10" : "hover:bg-slate-50/70"
          }`}
        >
          <div className="col-span-1 flex items-center">
            <input
              type="checkbox"
              className="w-4 h-4 rounded border-border-strong text-primary focus:ring-primary/30 cursor-pointer accent-primary"
              checked={selectedIds.has(tx.id)}
              onChange={() => toggleSelectOne(tx.id)}
              title="Chọn giao dịch này"
            />
          </div>

          {/* Transaction Name & Icon */}
          <div className="col-span-3 flex items-center gap-3 min-w-0 pr-2">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0 border border-border/60"
              style={{ backgroundColor: `${tx.category?.color || "#ea580c"}20` }}
            >
              {tx.category?.icon ?? "💳"}
            </div>
            <div className="min-w-0">
              <p className="font-bold text-foreground truncate">
                {parseTransactionNote(tx.note || tx.description, tx.category?.name).description || tx.category?.name || "Giao dịch"}
              </p>
            </div>
          </div>

          {/* Category & Wallet Pill */}
          <div className="col-span-3 min-w-0 flex flex-wrap items-center gap-1.5 pr-2">
            <span
              className="inline-block text-xs px-2.5 py-0.5 rounded-full font-semibold truncate max-w-full"
              style={{
                backgroundColor: `${tx.category?.color || "#ea580c"}15`,
                color: tx.category?.color || "#ea580c",
                border: `1px solid ${tx.category?.color || "#ea580c"}30`,
              }}
            >
              {tx.category?.name}
            </span>
            {(() => {
              const detectedTag = parseTransactionNote(tx.note || tx.description, tx.category?.name).tag;
              if (!detectedTag) return null;
              return (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSearch(detectedTag);
                  }}
                  className="inline-flex items-center gap-1 font-medium px-2 py-0.5 rounded-full text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 transition-colors cursor-pointer"
                  title={`Lọc theo tag "${detectedTag}"`}
                >
                  <Tag size={10} className="text-primary" />
                  #{detectedTag}
                </button>
              );
            })()}
            {(() => {
              const isDebt = isDebtCategory(tx.category);
              const { person } = extractDebtPerson(tx.note || tx.description);
              const isSynced = (tx.note || tx.description)?.includes("[Đã vào sổ nợ]");
              if (!isDebt) return null;
              return (
                <>
                  {person && (
                    <span className="inline-block text-[11px] px-2 py-0.5 rounded-full font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/25 truncate max-w-[140px]">
                      👤 {person}
                    </span>
                  )}
                  {isSynced && (
                    <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-full font-medium bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                      📖 Đã vào sổ nợ
                    </span>
                  )}
                </>
              );
            })()}
            {labelChips(tx)}
            {tx.wallet && (
              <WalletBadge
                wallet={tx.wallet}
                size="sm"
              />
            )}
            {tx.hasEvidence && (
              <button
                type="button"
                onClick={() => openEvidence(tx)}
                className="inline-flex items-center gap-1 font-semibold px-2 py-0.5 rounded-full text-[11px] bg-primary/10 text-primary hover:bg-primary/20 border border-primary/25 transition-colors cursor-pointer shrink-0"
                title="Xem ảnh hóa đơn / bằng chứng"
              >
                <Paperclip size={11} />
                <span>Ảnh</span>
              </button>
            )}
          </div>

          {/* Date & Time (Desktop) */}
          <div className="col-span-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground block">{formatDate(tx.recordedAt)}</span>
            <span>{formatTime(tx.recordedAt)}</span>
            {balanceAfter(tx)}
          </div>

          {/* Amount & Actions */}
          <div className="col-span-3 flex items-center justify-end gap-2 min-w-0">
            <div className="flex items-center gap-1 min-w-0">
              {tx.type === "INCOME" ? (
                <ArrowUpRight size={15} className="text-emerald-600 shrink-0" />
              ) : (
                <ArrowDownLeft size={15} className="text-rose-600 shrink-0" />
              )}
              <span
                className={`font-extrabold text-sm md:text-base tabular-nums whitespace-nowrap ${
                  tx.type === "INCOME" ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {tx.type === "INCOME" ? "+" : "-"}
                {formatCurrency(Number(tx.amount))}
              </span>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-1 shrink-0">
              <Link
                href={`/transactions/${tx.id}/edit`}
                title="Chỉnh sửa"
                className="p-2.5 sm:p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-elevated transition-colors"
              >
                <Edit2 size={13} />
              </Link>
              <button
                onClick={() =>
                  setDeleteTarget({
                    id: tx.id,
                    name: tx.note || tx.description || tx.category?.name || "giao dịch",
                  })
                }
                title="Xóa giao dịch"
                className="p-2.5 sm:p-1.5 rounded-md text-muted-foreground hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        </div>
      ))}
    </div>
   </div>
   </div>
  </div>
 )}

 {/* ─── 4. PAGINATION CONTROLS ─────────────────────────────────── */}
 {totalPages > 1 && (
 <div className="card p-3.5 border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground bg-card">
 <span>
 {viewMode === "grouped" ? (
 <>
 Hiển thị ngày {(currentPage - 1) * pageSize + 1} -{" "}
 {Math.min(currentPage * pageSize, groupedDays.length)} trên tổng số {groupedDays.length} ngày
 </>
 ) : (
 <>
 Hiển thị giao dịch {(currentPage - 1) * pageSize + 1} -{" "}
 {Math.min(currentPage * pageSize, filtered.length)} trên tổng số {filtered.length} giao dịch
 </>
 )}
 </span>

 <div className="flex items-center gap-1.5">
 <button
 disabled={currentPage === 1}
 aria-label="Trang trước"
 onClick={() => setPage((p) => Math.max(1, p - 1))}
 className="p-2.5 sm:p-1.5 rounded-md bg-elevated border border-border text-foreground enabled:hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
 >
 <ChevronLeft size={16} />
 </button>
 <span className="px-3 py-1 font-bold text-foreground bg-primary/10 rounded-md border border-primary/20 whitespace-nowrap">
 Trang {currentPage} / {totalPages}
 </span>
 <button
 disabled={currentPage === totalPages}
 aria-label="Trang sau"
 onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
 className="p-2.5 sm:p-1.5 rounded-md bg-elevated border border-border text-foreground enabled:hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
 >
 <ChevronRight size={16} />
 </button>
 </div>
 </div>
 )}

 <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
 <AlertDialogContent>
 <AlertDialogHeader>
 <AlertDialogTitle>Xác nhận xóa giao dịch</AlertDialogTitle>
 <AlertDialogDescription>
 Bạn có chắc chắn muốn xóa giao dịch &ldquo;{deleteTarget?.name}&rdquo;? Giao dịch được giữ trong Thùng rác 30 ngày.
 </AlertDialogDescription>
 </AlertDialogHeader>
 <AlertDialogFooter>
 <AlertDialogCancel onClick={() => setDeleteTarget(null)}>
 Hủy bỏ
 </AlertDialogCancel>
 <AlertDialogAction
 disabled={isDeletingSingle}
 onClick={async (e) => {
 // Giữ dialog mở tới khi server trả kết quả; chỉ báo thành công khi xóa thật sự thành công
 e.preventDefault();
 if (!deleteTarget || isDeletingSingle) return;
 setIsDeletingSingle(true);
 try {
 const res = await deleteTransaction(deleteTarget.id);
 if (res && "error" in res && res.error) {
 toast.error(String(res.error));
 return;
 }
 toastDeleted(
 res && "pairDeleted" in res && res.pairDeleted
 ? "Đã xóa giao dịch chuyển khoản (cả 2 vế)"
 : "Đã xóa giao dịch",
 res && "batchId" in res ? res.batchId : undefined
 );
 setDeleteTarget(null);
 } catch {
 toast.error("Không thể xóa giao dịch. Vui lòng thử lại.");
 } finally {
 setIsDeletingSingle(false);
 }
 }}
 >
 {isDeletingSingle ? "Đang xóa..." : "Xóa giao dịch"}
 </AlertDialogAction>
 </AlertDialogFooter>
 </AlertDialogContent>
 </AlertDialog>
  {/* Evidence Lightbox Modal */}
  <EvidenceModal
    isOpen={!!selectedEvidence}
    onClose={() => setSelectedEvidence(null)}
    imageUrl={selectedEvidence?.url}
    title={selectedEvidence?.title}
    subtitle={selectedEvidence?.subtitle}
  />
      {/* Bulk Action Floating Bar */}
      <BulkActionBar
        selectedCount={selectedIds.size}
        itemName="giao dịch"
        actions={
          <BulkEditControls
            ids={Array.from(selectedIds)}
            categories={categories.filter((c) => !c.isHidden)}
            wallets={wallets}
            labelNames={labelNames}
            onDone={() => setSelectedIds(new Set())}
          />
        }
        deleteNotice="Các giao dịch được giữ trong Thùng rác 30 ngày."
        onClearSelection={() => setSelectedIds(new Set())}
        onConfirmDelete={async () => {
          const res = await deleteTransactions(Array.from(selectedIds));
          if ((res as any)?.error) {
            toast.error((res as any).error);
          } else {
            toastDeleted(`Đã xóa ${res.count ?? selectedIds.size} giao dịch`, (res as any).batchId);
            setSelectedIds(new Set());
          }
        }}
      />
 </div>
 );
}
