"use client";


import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Landmark,
  Building2,
  CreditCard,
  Plus,
  ArrowRight,
  ArrowLeftRight,
  Edit2,
  Trash2,
  RefreshCw,
  Banknote,
  Coins,
  Wallet as WalletIcon,
  Loader2,
} from "lucide-react";
import { formatCurrency, cn, toVNDateInputValue } from "@/lib/utils";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import {
  createWallet,
  updateWallet,
  deleteWallet,
  reassignTransactions,
  transferBetweenWallets,
} from "@/actions/wallets";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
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
import { getWalletKind, WALLET_KIND_EMOJI, type WalletKind } from "@/lib/credit-card";
import { sumMoney } from "@/lib/money";
import { CreditCardSection, type CreditInfo } from "./credit-card-section";
import { CreditCardFields } from "./credit-card-fields";
import { WalletBalanceFields } from "./wallet-balance-fields";
import { ForeignAmount } from "@/components/ui/foreign-amount";
import { formatForeign, isForeign } from "@/lib/currency";
import { BANKS } from "@/lib/vietqr";
import { FitAmount } from "@/components/ui/fit-amount";

interface WalletItem {
  id: string;
  name: string;
  bankName: string | null;
  accountNumber: string | null;
  balance: number;
  currentBalance: number;
  currency: string;
  openingOriginal: number | null;
  /** Chỉ ví ngoại tệ: số dư theo ngoại tệ và giá trị theo tỷ giá hôm nay */
  foreign: { amount: number; todayVnd: number | null } | null;
  income: number;
  expense: number;
  txCount: number;
  color: string | null;
  icon: string | null;
  isDefault: boolean;
  createdAt: string;
  type?: WalletKind | null;
  creditLimit?: number | null;
  statementDay?: number | null;
  paymentDueDay?: number | null;
  credit: CreditInfo | null;
}

interface WalletsClientProps {
  initialWallets: WalletItem[];
  unassignedCount: number;
}

export function WalletsClient({ initialWallets, unassignedCount }: WalletsClientProps) {
  const router = useRouter();
  const wallets = initialWallets;
  const [isPending, startTransition] = useTransition();

  // Modal states
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [createType, setCreateType] = useState<WalletKind>("BANK");

  const [editingWallet, setEditingWallet] = useState<WalletItem | null>(null);
  const [editType, setEditType] = useState<WalletKind>("BANK");

  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Chặn gửi form 2 lần (double-click / mạng chậm) → tránh tạo 2 ví, cộng số dư đầu kỳ 2 lần
  const [isSavingWallet, setIsSavingWallet] = useState(false);
  const [isDeletingWallet, setIsDeletingWallet] = useState(false);
  const [isReassignOpen, setIsReassignOpen] = useState(false);
  const [reassignChoice, setReassignTargetId] = useState<string>("");
  // Lựa chọn trống hoặc ví đã bị xóa → ví đầu tiên hiện có
  const reassignTargetId = wallets.some((w) => w.id === reassignChoice) ? reassignChoice : wallets[0]?.id || "";

  // Transfer between wallets modal state
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [transferFromId, setTransferFromId] = useState<string>(wallets[0]?.id || "");
  const [transferToId, setTransferToId] = useState<string>(wallets[1]?.id || "");
  const [transferAmount, setTransferAmount] = useState<number | string>("");
  const [transferFee, setTransferFee] = useState<number | string>(0);
  const [transferOriginal, setTransferOriginal] = useState(0);
  const transferSides = wallets.filter((w) => (w.id === transferFromId || w.id === transferToId) && isForeign(w.currency));
  const transferForeign = transferSides.length === 1 ? transferSides[0] : null;

  // Cash vs Bank vs Credit card categorization
  const cashWallets = wallets.filter((w) => getWalletKind(w) === "CASH");
  const bankWallets = wallets.filter((w) => getWalletKind(w) === "BANK");
  const creditWallets = wallets.filter((w) => getWalletKind(w) === "CREDIT");
  // Ví có số dư thực (thẻ tín dụng là khoản nợ, không phải tiền đang có)
  const moneyWallets = wallets.filter((w) => getWalletKind(w) !== "CREDIT");

  // Summary stats
  const totalBalance = sumMoney(moneyWallets.map((w) => w.currentBalance));
  const totalCreditDebt = sumMoney(creditWallets.map((w) => w.credit?.creditDebt ?? 0));
  const totalCreditLimit = sumMoney(creditWallets.map((w) => w.credit?.creditLimit ?? 0));
  const creditDueCount = creditWallets.filter((w) =>
    ["DUE_SOON", "OVERDUE"].includes(w.credit?.statement.status ?? "")
  ).length;
  const totalCashBalance = sumMoney(cashWallets.map((w) => w.currentBalance));
  const totalBankBalance = sumMoney(bankWallets.map((w) => w.currentBalance));
  const totalIncome = sumMoney(wallets.map((w) => w.income));
  const totalExpense = sumMoney(wallets.map((w) => w.expense));
  const totalTxs = wallets.reduce((sum, w) => sum + w.txCount, 0);

  // Bank / Cash Theme Helper
  const getCardTheme = (wallet: WalletItem) => {
    const isCash = getWalletKind(wallet) === "CASH";
    if (isCash) {
      return {
        isCash: true,
        gradient: "from-emerald-700 via-teal-800 to-emerald-950",
        chipColor: "",
        badgeBg: "bg-emerald-400/20 text-emerald-100 border-emerald-300/30",
        bankTitle: "VÍ TIỀN MẶT",
        icon: Banknote,
      };
    }

    const bank = (wallet.bankName || wallet.name || "").toLowerCase();
    if (bank.includes("tpbank") || bank.includes("tpb")) {
      return {
        isCash: false,
        gradient: "from-violet-700 via-purple-700 to-indigo-900",
        chipColor: "bg-amber-300/80",
        badgeBg: "bg-white/15 text-white border-white/20",
        bankTitle: "TPBank",
        icon: Landmark,
      };
    }
    if (bank.includes("techcombank") || bank.includes("tcb")) {
      return {
        isCash: false,
        gradient: "from-rose-600 via-red-700 to-rose-950",
        chipColor: "bg-amber-300/80",
        badgeBg: "bg-white/15 text-white border-white/20",
        bankTitle: "Techcombank",
        icon: Building2,
      };
    }
    if (bank.includes("vietcombank") || bank.includes("vcb")) {
      return {
        isCash: false,
        gradient: "from-emerald-700 via-teal-800 to-slate-900",
        chipColor: "bg-amber-300/80",
        badgeBg: "bg-white/15 text-white border-white/20",
        bankTitle: "Vietcombank",
        icon: Building2,
      };
    }
    return {
      isCash: false,
      gradient: "from-slate-800 via-slate-900 to-zinc-950",
      chipColor: "bg-amber-300/80",
      badgeBg: "bg-white/15 text-white border-white/20",
      bankTitle: wallet.bankName || "Tài khoản ngân hàng",
      icon: CreditCard,
    };
  };

  // Form submit handlers
  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSavingWallet) return;
    const fd = new FormData(e.currentTarget);
    setIsSavingWallet(true);
    try {
      const res = await createWallet(fd);
      if (res.error) {
        toast.error(res.message || "Vui lòng kiểm tra lại thông tin");
      } else {
        toast.success("Đã thêm tài khoản / ví mới!");
        setIsCreateOpen(false);
        router.refresh();
      }
    } catch {
      toast.error("Không thể tạo tài khoản / ví. Vui lòng thử lại.");
    } finally {
      setIsSavingWallet(false);
    }
  }

  async function handleUpdate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingWallet || isSavingWallet) return;
    const fd = new FormData(e.currentTarget);
    setIsSavingWallet(true);
    try {
      const res = await updateWallet(editingWallet.id, fd);
      if (res.error) {
        toast.error(res.message || "Vui lòng kiểm tra lại thông tin");
      } else {
        toast.success("Đã cập nhật thông tin tài khoản / ví!");
        setEditingWallet(null);
        router.refresh();
      }
    } catch {
      toast.error("Không thể cập nhật tài khoản / ví. Vui lòng thử lại.");
    } finally {
      setIsSavingWallet(false);
    }
  }

  async function handleDelete(e?: React.MouseEvent) {
    // Giữ dialog mở tới khi xóa xong và báo lỗi nếu thất bại
    e?.preventDefault();
    if (!deletingId || isDeletingWallet) return;
    setIsDeletingWallet(true);
    try {
      const res = await deleteWallet(deletingId);
      if (res.success) {
        toast.success("Đã xóa tài khoản / ví!");
        setDeletingId(null);
        router.refresh();
      } else {
        toast.error(String((res as any)?.error || "Không thể xóa tài khoản / ví. Vui lòng thử lại."));
      }
    } catch {
      toast.error("Không thể xóa tài khoản / ví. Vui lòng thử lại.");
    } finally {
      setIsDeletingWallet(false);
    }
  }

  async function handleReassign() {
    if (!reassignTargetId) return;
    const res = await reassignTransactions("UNASSIGNED", reassignTargetId);
    if (res.success) {
      toast.success("Đã chuyển các giao dịch sang tài khoản mới!");
      setIsReassignOpen(false);
      router.refresh();
    } else if ((res as any)?.error) {
      toast.error(String((res as any).error));
    }
  }

  // Chọn trùng ví thì hai đầu đổi chỗ cho nhau, không để form kẹt
  function pickTransferFrom(id: string) {
    if (id === transferToId) setTransferToId(transferFromId);
    setTransferFromId(id);
  }
  function pickTransferTo(id: string) {
    if (id === transferFromId) setTransferFromId(transferToId);
    setTransferToId(id);
  }

  function handleTransferSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await transferBetweenWallets(fd);
      if ("error" in res && res.error) {
        toast.error(String(res.error));
      } else if ("amount" in res) {
        toast.success(
          `Đã chuyển ${formatCurrency(Number(res.amount))} từ "${res.fromName}" sang "${res.toName}"!`
        );
        setIsTransferOpen(false);
        setTransferAmount("");
        setTransferFee(0);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* ─── Header ────────────────────────────────────────────── */}
      <PageHeader
        icon={Landmark}
        title={pageTitle("/wallets")}
        subtitle="Quản lý tài khoản ngân hàng, thẻ tín dụng và ví tiền mặt, kiểm soát số dư thực tế"
        actions={
          <>
            {unassignedCount > 0 && (
            <button
              type="button"
              onClick={() => setIsReassignOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-semibold shadow-2xs transition-all cursor-pointer"
            >
              <RefreshCw size={13} className="text-amber-700" />
              <span>Gán {unassignedCount} GD chưa có ví</span>
            </button>
          )}

          {moneyWallets.length >= 2 && (
            <button
              type="button"
              onClick={() => {
                setTransferFromId(moneyWallets[0]?.id || "");
                setTransferToId(moneyWallets[1]?.id || "");
                setIsTransferOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-orange-200 bg-orange-50 text-orange-800 hover:bg-orange-100 text-xs font-bold shadow-2xs transition-all cursor-pointer"
            >
              <ArrowLeftRight size={14} className="text-orange-600" />
              <span>Chuyển tiền giữa các ví</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setCreateType("BANK");
              setIsCreateOpen(true);
            }}
            className="btn-primary"
          >
            <Plus size={16} /> Thêm tài khoản / ví mới
          </button>
          </>
        }
      />

      {/* ─── KPI Overview (Separates Cash vs Bank) ─────────────── */}
      <div
        className={cn(
          "grid grid-cols-2 gap-3 md:gap-4",
          creditWallets.length > 0 ? "md:grid-cols-3 xl:grid-cols-5" : "xl:grid-cols-4"
        )}
      >
        {/* Tổng số dư thực tế */}
        <div className="card p-4 flex flex-col justify-between min-w-0 overflow-hidden border-primary/20 bg-primary/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="text-xs font-semibold uppercase tracking-wider min-w-0 truncate text-primary">
              Tổng số dư thực tế
            </span>
            <div className="w-8 h-8 shrink-0 rounded-lg bg-primary/15 flex items-center justify-center text-primary">
              <Landmark size={16} />
            </div>
          </div>
          <div className="mt-2">
            <p className="text-xl md:text-2xl font-extrabold text-foreground min-w-0">
              <FitAmount>{formatCurrency(totalBalance)}</FitAmount>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Từ {moneyWallets.length} tài khoản & ví{creditWallets.length > 0 ? " (không gồm thẻ tín dụng)" : ""}
            </p>
          </div>
        </div>

        {/* Tiền mặt trong ví */}
        <div className="card p-4 flex flex-col justify-between min-w-0 overflow-hidden border-emerald-500/25 bg-emerald-500/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="text-xs font-semibold uppercase tracking-wider min-w-0 truncate text-emerald-700">
              Tiền mặt trong ví
            </span>
            <div className="w-8 h-8 shrink-0 rounded-lg bg-emerald-500/15 flex items-center justify-center text-emerald-600">
              <Banknote size={16} />
            </div>
          </div>
          <div className="mt-2">
            <p className="text-xl md:text-2xl font-extrabold text-emerald-600 min-w-0">
              <FitAmount>{formatCurrency(totalCashBalance)}</FitAmount>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {cashWallets.length} ví tiền mặt hoạt động
            </p>
          </div>
        </div>

        {/* Tiền trong ngân hàng */}
        <div className="card p-4 flex flex-col justify-between min-w-0 overflow-hidden border-violet-500/20 bg-violet-500/5">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="text-xs font-semibold uppercase tracking-wider min-w-0 truncate text-violet-700">
              Số dư ngân hàng
            </span>
            <div className="w-8 h-8 shrink-0 rounded-lg bg-violet-500/15 flex items-center justify-center text-violet-600">
              <CreditCard size={16} />
            </div>
          </div>
          <div className="mt-2">
            <p className="text-xl md:text-2xl font-extrabold text-violet-700 min-w-0">
              <FitAmount>{formatCurrency(totalBankBalance)}</FitAmount>
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {bankWallets.length} tài khoản ngân hàng
            </p>
          </div>
        </div>

        {/* Tổng GD */}
        <div className="card p-4 flex flex-col justify-between min-w-0 overflow-hidden border-border bg-card">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="text-xs font-semibold uppercase tracking-wider min-w-0 truncate text-muted-foreground">
              Tổng giao dịch
            </span>
            <div className="w-8 h-8 shrink-0 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600">
              <WalletIcon size={16} />
            </div>
          </div>
          <div className="mt-2">
            <p className="text-xl md:text-2xl font-extrabold text-foreground truncate">
              {totalTxs} GD
            </p>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              +{formatCurrency(totalIncome)} · -{formatCurrency(totalExpense)}
            </p>
          </div>
        </div>

        {/* Dư nợ thẻ tín dụng */}
        {creditWallets.length > 0 && (
          <div className="card p-4 flex flex-col justify-between min-w-0 overflow-hidden border-indigo-500/20 bg-indigo-500/5">
            <div className="flex items-center justify-between gap-2 text-muted">
              <span className="text-xs font-semibold uppercase tracking-wider min-w-0 truncate text-indigo-700">
                Dư nợ thẻ tín dụng
              </span>
              <div className="w-8 h-8 shrink-0 rounded-lg bg-indigo-500/15 flex items-center justify-center text-indigo-600">
                <CreditCard size={16} />
              </div>
            </div>
            <div className="mt-2">
              <p className="text-xl md:text-2xl font-extrabold text-rose-600 min-w-0">
                <FitAmount>{formatCurrency(totalCreditDebt)}</FitAmount>
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Hạn mức {formatCurrency(totalCreditLimit)} · {creditWallets.length} thẻ
                {creditDueCount > 0 ? ` · ${creditDueCount} thẻ sắp/đã đến hạn` : ""}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* ─── Empty state (no wallets are auto-created) ───────────── */}
      {wallets.length === 0 && (
        <div className="card p-8 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-xl bg-orange-50 border border-orange-200 text-orange-700 flex items-center justify-center">
            <Landmark size={22} />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-bold text-foreground">Tạo ví đầu tiên</h2>
            <p className="text-sm text-slate-600">
              Thêm tài khoản ngân hàng hoặc ví tiền mặt để theo dõi số dư. Giao dịch hiện có sẽ nằm ở mục &quot;Chưa gán tài khoản&quot;.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateType("BANK");
              setIsCreateOpen(true);
            }}
            className="btn-primary inline-flex"
          >
            <Plus size={16} /> Thêm tài khoản / ví
          </button>
        </div>
      )}

      {/* ─── Grid of Cards (Bank & Cash) ───────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
        {moneyWallets.map((wallet) => {
          const theme = getCardTheme(wallet);

          return (
            <div
              key={wallet.id}
              className="card p-0 overflow-hidden border border-border/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
            >
              {/* Card Face UI */}
              <div
                className={`p-5 bg-gradient-to-br ${theme.gradient} text-white relative overflow-hidden rounded-t-xl min-h-[170px] flex flex-col justify-between`}
              >
                {/* Background decorative circles */}
                <div className="absolute -right-8 -bottom-8 w-36 h-36 rounded-full bg-white/5 pointer-events-none" />
                <div className="absolute right-12 -top-8 w-24 h-24 rounded-full bg-white/5 pointer-events-none" />

                {/* Card Top: Bank/Cash Title & Status */}
                <div className="flex items-center justify-between gap-2 z-10">
                  <div className="flex items-center gap-2 min-w-0">
                    {React.createElement(theme.icon, { size: 20, className: "text-white/90 shrink-0" })}
                    <span className="font-extrabold tracking-tight text-sm uppercase truncate">
                      {theme.bankTitle}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 min-w-0">
                    {wallet.isDefault && (
                      <span className="shrink-0 whitespace-nowrap text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-amber-400 text-slate-900 shadow-2xs">
                        Mặc định
                      </span>
                    )}
                    <span className={`min-w-0 truncate max-w-[160px] text-[10px] font-semibold px-2 py-0.5 rounded-full border ${theme.badgeBg}`} title={wallet.name}>
                      {wallet.name}
                    </span>
                  </div>
                </div>

                {/* Center: EMV Chip & Account number OR Cash Wallet Badge */}
                {theme.isCash ? (
                  <div className="my-2 z-10 flex items-center justify-between">
                    <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-white text-xs font-semibold">
                      <Coins size={15} />
                      <span>Tiền mặt trong ví</span>
                    </div>
                    <span className="text-[11px] font-mono tracking-wider text-emerald-200 uppercase">
                      {wallet.currency} • Cash
                    </span>
                  </div>
                ) : (
                  <div className="my-2 z-10 flex items-center justify-between">
                    {/* EMV Chip */}
                    <div className={`w-9 h-6 rounded-md ${theme.chipColor} border border-amber-400/50 flex flex-col justify-around p-0.5 shadow-xs`}>
                      <div className="w-full h-0.5 bg-amber-600/40 rounded" />
                      <div className="w-full h-0.5 bg-amber-600/40 rounded" />
                    </div>

                    {/* Account Number */}
                    <div className="font-mono text-xs tracking-widest text-white/80">
                      {wallet.accountNumber
                        ? wallet.accountNumber.length > 4
                          ? `•••• •••• ${wallet.accountNumber.slice(-4)}`
                          : wallet.accountNumber
                        : "•••• •••• ••••"}
                    </div>
                  </div>
                )}

                {/* Card Bottom: Balance */}
                <div className="z-10">
                  <span className="text-[10px] text-white/70 uppercase font-semibold tracking-wider block">
                    {theme.isCash ? "Số dư tiền mặt" : "Số dư khả dụng"}
                  </span>
                  <p className="text-xl md:text-2xl font-black tracking-tight text-white mt-0.5 min-w-0">
                    <FitAmount>{wallet.foreign ? formatForeign(wallet.foreign.amount, wallet.currency) : formatCurrency(wallet.currentBalance)}</FitAmount>
                  </p>
                  {wallet.foreign && (
                    <p className="text-[11px] text-white/80">
                      Ghi sổ {formatCurrency(wallet.currentBalance)}
                      {wallet.foreign.todayVnd !== null && <>, hôm nay {formatCurrency(wallet.foreign.todayVnd)}</>}
                    </p>
                  )}
                </div>
              </div>

              {/* Card Footer: Stats & Actions */}
              <div className="p-4 bg-card flex-1 flex flex-col justify-between">
                {/* Mini Stats */}
                <div className="grid grid-cols-3 gap-2 py-2 border-b border-border/70 text-center">
                  <div className="min-w-0 overflow-hidden">
                    <span className="text-[10px] text-muted-foreground block">Thu vào</span>
                    <span className="text-xs font-bold text-emerald-600 min-w-0 block">
                      <FitAmount>+{formatCurrency(wallet.income)}</FitAmount>
                    </span>
                  </div>
                  <div className="min-w-0 overflow-hidden">
                    <span className="text-[10px] text-muted-foreground block">Chi ra</span>
                    <span className="text-xs font-bold text-rose-600 min-w-0 block">
                      <FitAmount>-{formatCurrency(wallet.expense)}</FitAmount>
                    </span>
                  </div>
                  <div className="min-w-0 overflow-hidden">
                    <span className="text-[10px] text-muted-foreground block">Giao dịch</span>
                    <span className="text-xs font-bold text-foreground block">
                      {wallet.txCount} GD
                    </span>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-between pt-3 gap-2">
                  <Link
                    href={`/transactions?wallet=${wallet.id}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:text-orange-700 transition-colors rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    <span>Lọc giao dịch</span>
                    <ArrowRight size={13} />
                  </Link>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingWallet(wallet);
                        setEditType(getWalletKind(wallet));
                      }}
                      className="p-2 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                      title="Chỉnh sửa thông tin"
                    >
                      <Edit2 size={13} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeletingId(wallet.id)}
                      className="p-2 rounded-lg border border-border text-muted-foreground hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/50"
                      title="Xóa tài khoản"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* ─── Thẻ tín dụng ─────────────────────────────────────── */}
      {wallets.length > 0 && (
        <CreditCardSection
          cards={creditWallets}
          sources={moneyWallets}
          onAdd={() => {
            setCreateType("CREDIT");
            setIsCreateOpen(true);
          }}
          onEdit={(card) => {
            const w = creditWallets.find((x) => x.id === card.id);
            if (!w) return;
            setEditingWallet(w);
            setEditType("CREDIT");
          }}
          onDelete={(id) => setDeletingId(id)}
        />
      )}

      {/* ─── Modal Thêm tài khoản / ví mới ─────────────────────── */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="pr-8">Thêm tài khoản / ví mới</DialogTitle>
            <DialogDescription>
              Tạo tài khoản ngân hàng hoặc ví tiền mặt để quản lý chi tiêu
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className="space-y-4 pt-2">
            {/* Wallet Type Switcher */}
            <div>
              <label className="text-xs font-semibold text-foreground block mb-1.5">
                Loại tài khoản / ví <span className="text-rose-500">*</span>
              </label>
              <WalletTypeSwitcher value={createType} onChange={setCreateType} />
            </div>

            {/* Name */}
            <div>
              <label htmlFor="wallet-name" className="text-xs font-semibold text-foreground block mb-1">
                Tên hiển thị <span className="text-rose-500">*</span>
              </label>
              <input
                id="wallet-name"
                type="text"
                name="name"
                required
                placeholder={
                  createType === "CASH"
                    ? "VD: Tiền mặt trong ví, Tiền tiêu vặt, Két sắt..."
                    : createType === "CREDIT"
                    ? "VD: Thẻ Visa TPBank, Techcombank Spark..."
                    : "VD: TPBank - TK 2, Techcombank..."
                }
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
              />
            </div>

            <input type="hidden" name="type" value={createType} />

            {/* Conditional fields based on type */}
            {createType === "CREDIT" ? (
              <CreditCardFields />
            ) : createType === "CASH" ? (
              <>
                <input type="hidden" name="bankName" value="CASH" />
                <input type="hidden" name="accountNumber" value="" />
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2">
                  <Coins size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Ví tiền mặt:</span> Theo dõi tiền giấy, tiền xu trong ví. Khi thêm giao dịch chi tiêu tiền mặt, chọn ví này để quản lý chính xác số tiền còn lại trong ví.
                  </div>
                </div>
              </>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label htmlFor="wallet-bankName" className="text-xs font-semibold text-foreground block mb-1">
                    Ngân hàng
                  </label>
                  <select
                    id="wallet-bankName"
                    name="bankName"
                    className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
                  >
                    {BANKS.map((b) => <option key={b.bin} value={b.name}>{b.name}</option>)}
                    <option value="Khác">Ngân hàng khác</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="wallet-accountNumber" className="text-xs font-semibold text-foreground block mb-1">
                    Số tài khoản (nếu có)
                  </label>
                  <input
                    id="wallet-accountNumber"
                    type="text"
                    name="accountNumber"
                    placeholder="VD: 53510122..."
                    className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
                  />
                </div>
              </div>
            )}

            {createType !== "CREDIT" && <WalletBalanceFields />}

            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="isDefaultCreate"
                name="isDefault"
                value="true"
                className="rounded border-border"
              />
              <label htmlFor="isDefaultCreate" className="text-xs font-medium text-foreground cursor-pointer">
                Đặt làm tài khoản chính mặc định
              </label>
            </div>

            <DialogFooter className="pt-3">
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-border text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Hủy
              </button>
              <button type="submit" className="btn-primary text-xs disabled:opacity-60" disabled={isSavingWallet}>
                {isSavingWallet
                  ? "Đang lưu..."
                  : `Tạo ${createType === "CASH" ? "ví tiền mặt" : createType === "CREDIT" ? "thẻ tín dụng" : "tài khoản"}`}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─── Modal Chỉnh sửa tài khoản / ví ─────────────────────── */}
      <Dialog open={!!editingWallet} onOpenChange={(open) => !open && setEditingWallet(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="pr-8">Chỉnh sửa tài khoản / ví</DialogTitle>
            <DialogDescription>
              Cập nhật tên, loại tài khoản hoặc số dư ban đầu
            </DialogDescription>
          </DialogHeader>

          {editingWallet && (
            <form onSubmit={handleUpdate} className="space-y-4 pt-2">
              {/* Type Switcher in Edit */}
              <div>
                <label className="text-xs font-semibold text-foreground block mb-1.5">
                  Loại tài khoản / ví
                </label>
                <WalletTypeSwitcher value={editType} onChange={setEditType} />
              </div>

              <div>
                <label htmlFor="wallet-name-2" className="text-xs font-semibold text-foreground block mb-1">
                  Tên tài khoản / ví <span className="text-rose-500">*</span>
                </label>
                <input
                  id="wallet-name-2"
                  type="text"
                  name="name"
                  required
                  defaultValue={editingWallet.name}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
                />
              </div>

              <input type="hidden" name="type" value={editType} />

              {editType === "CREDIT" ? (
                <CreditCardFields
                  defaults={{
                    bankName: editingWallet.bankName !== "CASH" ? editingWallet.bankName : null,
                    accountNumber: editingWallet.accountNumber,
                    creditLimit: editingWallet.creditLimit ?? null,
                    openingDebt: Math.max(0, -editingWallet.balance),
                    statementDay: editingWallet.statementDay ?? null,
                    paymentDueDay: editingWallet.paymentDueDay ?? null,
                  }}
                />
              ) : editType === "CASH" ? (
                <>
                  <input type="hidden" name="bankName" value="CASH" />
                  <input type="hidden" name="accountNumber" value="" />
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2">
                    <Coins size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Ví tiền mặt:</span> Quản lý tiền mặt thực tế trong ví cá nhân.
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <div>
                    <label htmlFor="wallet-bankName-2" className="text-xs font-semibold text-foreground block mb-1">
                      Ngân hàng
                    </label>
                    <select
                      id="wallet-bankName-2"
                      name="bankName"
                      defaultValue={editingWallet.bankName && editingWallet.bankName !== "CASH" ? editingWallet.bankName : "TPBank"}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
                    >
                      {BANKS.map((b) => <option key={b.bin} value={b.name}>{b.name}</option>)}
                      <option value="Khác">Ngân hàng khác</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="wallet-accountNumber-2" className="text-xs font-semibold text-foreground block mb-1">
                      Số tài khoản
                    </label>
                    <input
                      id="wallet-accountNumber-2"
                      type="text"
                      name="accountNumber"
                      defaultValue={editingWallet.accountNumber || ""}
                      placeholder="VD: 53510122..."
                      className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
                    />
                  </div>
                </div>
              )}

              {editType !== "CREDIT" && <WalletBalanceFields key={editingWallet.id} defaults={editingWallet} />}

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isDefaultEdit"
                  name="isDefault"
                  value="true"
                  defaultChecked={editingWallet.isDefault}
                  className="rounded border-border"
                />
                <label htmlFor="isDefaultEdit" className="text-xs font-medium text-foreground cursor-pointer">
                  Đặt làm tài khoản chính mặc định
                </label>
              </div>

              <DialogFooter className="pt-3">
                <button
                  type="button"
                  onClick={() => setEditingWallet(null)}
                  className="px-4 py-2 rounded-xl border border-border text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Hủy
                </button>
                <button type="submit" className="btn-primary text-xs disabled:opacity-60" disabled={isSavingWallet}>
                  {isSavingWallet ? "Đang lưu..." : "Lưu thay đổi"}
                </button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* ─── Modal Gán giao dịch chưa có ví ───────────────────── */}
      <Dialog open={isReassignOpen} onOpenChange={setIsReassignOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="pr-8">Gán giao dịch chưa liên kết tài khoản</DialogTitle>
            <DialogDescription>
              Hiện có {unassignedCount} giao dịch chưa được liên kết với tài khoản nào. Bạn muốn gán vào tài khoản nào?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-3">
            <div>
              <label htmlFor="wallet-reassign-target" className="text-xs font-semibold text-foreground block mb-1">
                Chọn tài khoản nhận
              </label>
              <select
                id="wallet-reassign-target"
                value={reassignTargetId}
                onChange={(e) => setReassignTargetId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-border bg-card outline-none focus:border-primary"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {WALLET_KIND_EMOJI[getWalletKind(w)]} {w.name} {w.bankName && w.bankName !== "CASH" ? `(${w.bankName})` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <DialogFooter>
            <button
              type="button"
              onClick={() => setIsReassignOpen(false)}
              className="px-4 py-2 rounded-xl border border-border text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleReassign}
              className="btn-primary text-xs"
            >
              Xác nhận gán {unassignedCount} giao dịch
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─── Modal Chuyển tiền nội bộ giữa các ví ─────────────── */}
      <Dialog open={isTransferOpen} onOpenChange={setIsTransferOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 pr-8">
              <ArrowLeftRight size={18} className="text-orange-600" />
              <span>Chuyển tiền nội bộ giữa các ví</span>
            </DialogTitle>
            <DialogDescription>
              Luân chuyển số dư giữa các tài khoản ngân hàng và ví tiền mặt mà không làm phình ảo Tổng Thu/Chi tiêu dùng trong báo cáo tháng.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleTransferSubmit} className="space-y-4 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 sm:items-end">
              <div>
                <label htmlFor="wallet-fromWalletId" className="text-xs font-semibold text-foreground block mb-1">
                  Từ ví nguồn *
                </label>
                <select
                  id="wallet-fromWalletId"
                  name="fromWalletId"
                  value={transferFromId}
                  onChange={(e) => pickTransferFrom(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border bg-card outline-none focus:border-primary font-medium"
                  required
                >
                  {moneyWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatCurrency(w.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setTransferFromId(transferToId);
                  setTransferToId(transferFromId);
                }}
                aria-label="Đảo chiều ví nguồn và ví đích"
                title="Đảo chiều"
                className="justify-self-center p-2.5 rounded-xl border border-border bg-card text-primary hover:bg-muted cursor-pointer"
              >
                <ArrowLeftRight size={14} aria-hidden="true" />
              </button>

              <div>
                <label htmlFor="wallet-toWalletId" className="text-xs font-semibold text-foreground block mb-1">
                  Sang ví đích *
                </label>
                <select
                  id="wallet-toWalletId"
                  name="toWalletId"
                  value={transferToId}
                  onChange={(e) => pickTransferTo(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-border bg-card outline-none focus:border-primary font-medium"
                  required
                >
                  {moneyWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatCurrency(w.currentBalance)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="wallet-amount" className="text-xs font-semibold text-foreground block mb-1">
                Số tiền chuyển (₫) *
              </label>
              <SmartCurrencyInput
                id="wallet-amount"
                name="amount"
                value={transferAmount}
                onChangeValue={(val) => setTransferAmount(val)}
                placeholder="VD: 2.000.000"
                className="form-input"
                showQuickButtons
                showWordsPreview
                required
              />
            </div>
            {transferForeign && (
              <>
                <ForeignAmount key={transferForeign.id} currency={transferForeign.currency} label={`Số tiền ở ${transferForeign.name}`}
                  onChange={(original, vnd) => {
                    setTransferOriginal(original);
                    if (vnd > 0) setTransferAmount(vnd);
                  }} />
                <input type="hidden" name="originalAmount" value={transferOriginal || ""} />
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label htmlFor="wallet-fee" className="text-xs font-semibold text-foreground block mb-1">
                  Phí chuyển khoản (₫)
                </label>
                <SmartCurrencyInput
                  id="wallet-fee"
                  name="fee"
                  value={transferFee}
                  onChangeValue={(val) => setTransferFee(val)}
                  placeholder="0"
                  className="form-input"
                  showQuickButtons={false}
                />
              </div>

              <div>
                <label htmlFor="wallet-recordedAt" className="text-xs font-semibold text-foreground block mb-1">
                  Ngày thực hiện
                </label>
                <input
                  id="wallet-recordedAt"
                  type="date"
                  name="recordedAt"
                  defaultValue={toVNDateInputValue()}
                  className="form-input"
                />
              </div>
            </div>

            <div>
              <label htmlFor="wallet-note" className="text-xs font-semibold text-foreground block mb-1">
                Ghi chú (Tùy chọn)
              </label>
              <input
                id="wallet-note"
                type="text"
                name="note"
                placeholder="VD: Rút tiền mặt tiêu vặt, Nạp ví..."
                className="form-input"
              />
            </div>

            <DialogFooter className="pt-2">
              <button
                type="button"
                onClick={() => setIsTransferOpen(false)}
                className="px-4 py-2 rounded-xl border border-border text-xs font-medium text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isPending || transferFromId === transferToId}
                className="btn-primary text-xs disabled:opacity-60"
              >
                {isPending ? <Loader2 size={14} className="mr-1.5 animate-spin" /> : <ArrowLeftRight size={14} className="mr-1.5" />}
                {isPending ? "Đang chuyển..." : "Xác nhận chuyển tiền"}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─── Alert Xóa tài khoản ──────────────────────────────── */}
      <AlertDialog open={!!deletingId} onOpenChange={(open) => !open && setDeletingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xác nhận xóa tài khoản / ví?</AlertDialogTitle>
            <AlertDialogDescription>
              Các giao dịch đã liên kết với ví này sẽ được chuyển thành trạng thái &quot;Chưa gán tài khoản&quot;, không bị mất dữ liệu.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={isDeletingWallet}
              className="bg-rose-600 hover:bg-rose-700 text-white"
            >
              {isDeletingWallet ? "Đang xóa..." : "Xóa tài khoản / ví"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const WALLET_TYPE_OPTIONS: { value: WalletKind; label: string; activeCls: string }[] = [
  { value: "BANK", label: "🏦 Ngân hàng", activeCls: "bg-card text-foreground shadow-xs border border-border" },
  { value: "CASH", label: "💵 Tiền mặt", activeCls: "bg-emerald-600 text-white shadow-xs" },
  { value: "CREDIT", label: "💳 Thẻ tín dụng", activeCls: "bg-indigo-600 text-white shadow-xs" },
];

function WalletTypeSwitcher({ value, onChange }: { value: WalletKind; onChange: (v: WalletKind) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2 p-1 bg-muted/60 rounded-xl border border-border">
      {WALLET_TYPE_OPTIONS.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          className={cn(
            "flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold transition-all cursor-pointer",
            value === opt.value ? opt.activeCls : "text-muted-foreground hover:text-foreground"
          )}
        >
          <span className="truncate">{opt.label}</span>
        </button>
      ))}
    </div>
  );
}
