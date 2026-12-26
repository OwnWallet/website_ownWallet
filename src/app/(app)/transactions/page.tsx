import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { serializeData, getVNDateParts, getFilterDateRange, toInstant } from "@/lib/utils";
import { TX_LIST_COLUMNS, applyWalletScope, walletStatsDb, computeWalletScopeBalances, type WalletStat } from "@/lib/tx-aggregates";
import { tagsByTransaction } from "@/lib/tags-db";
import { ArrowLeftRight, Trash2 } from "lucide-react";
import { TransactionList } from "./transaction-list";
import Link from "next/link";

interface TransactionsPageProps {
  searchParams: Promise<{
    month?: string;
    year?: string;
    wallet?: string;
  }>;
}

export const metadata = { title: pageTitle("/transactions") };

export default async function TransactionsPage({ searchParams }: TransactionsPageProps) {
  const session = await auth();
  if (!session?.user?.id) return null;
  const userId = session.user.id;

  const resolvedSearchParams = (await searchParams) || {};
  const cookieStore = await cookies();
  const savedCookieWallet = cookieStore.get("ownwallet_selected_wallet")?.value;
  const initialWallet = resolvedSearchParams.wallet || savedCookieWallet || "ALL";
  let initialMonth: number | "ALL" | undefined = undefined;
  if (resolvedSearchParams.month) {
    if (resolvedSearchParams.month === "ALL" || resolvedSearchParams.month === "all") {
      initialMonth = "ALL";
    } else {
      const parsed = parseInt(resolvedSearchParams.month, 10);
      if (!isNaN(parsed) && parsed >= 1 && parsed <= 12) {
        initialMonth = parsed;
      }
    }
  }

  let initialYear: number | "ALL" | undefined = undefined;
  if (resolvedSearchParams.year) {
    if (resolvedSearchParams.year === "ALL" || resolvedSearchParams.year === "all") {
      initialYear = "ALL";
    } else {
      const parsed = parseInt(resolvedSearchParams.year, 10);
      if (!isNaN(parsed) && parsed >= 2000 && parsed <= 2100) {
        initialYear = parsed;
      }
    }
  }

  // Mặc định: tháng hiện tại theo giờ VN (server & client dùng cùng một kỳ)
  const nowVN = getVNDateParts(new Date());
  if (initialMonth === undefined) initialMonth = nowVN.month;
  if (initialYear === undefined) initialYear = nowVN.year;

  let transactions: any[] = [];
  let categories: any[] = [];
  let wallets: any[] = [];
  let scopeBalances: { opening: number; closing: number; creditDebt: number; scopeKind: string } | null = null;
  let labelNames: string[] = [];
  let loadError = false;
  const ALL_TIME_LIMIT = 2000;

  // Xem theo năm/tháng cụ thể: chỉ tải kỳ này + kỳ trước (để so sánh) theo ví đang chọn;
  // lũy kế trước kỳ (số dư đầu kỳ) được cộng bằng SQL → đúng cho mọi lượng giao dịch.
  // Xem "toàn thời gian": giữ giới hạn 2.000 giao dịch gần nhất.
  const isAllTime = initialYear === "ALL";
  const period = isAllTime ? null : getFilterDateRange(initialMonth, initialYear);
  const prevPeriod = !period
    ? null
    : period.month === "ALL"
    ? getFilterDateRange("ALL", period.year - 1)
    : getFilterDateRange(period.month === 1 ? 12 : period.month - 1, period.month === 1 ? period.year - 1 : period.year);

  try {
    let txQuery: any = db.orm.public.Transaction.where({ userId });
    if (period && prevPeriod) {
      txQuery = applyWalletScope(
        txQuery
          .where((t: any) => t.recordedAt.gte(toInstant(prevPeriod.from)))
          .where((t: any) => t.recordedAt.lte(toInstant(period.to))),
        initialWallet
      );
    }

    const [txs, evidenceRows, cats, rawWallets, statsAtOpen, statsAtClose, labels] = await Promise.all([
      txQuery
        .select(...TX_LIST_COLUMNS)
        .include("category", (cat: any) => cat)
        .include("wallet", (w: any) => w)
        .orderBy((t: any) => t.recordedAt.desc())
        .limit(isAllTime ? ALL_TIME_LIMIT : 20000)
        .all(),
      // Chỉ lấy id các giao dịch có ảnh — ảnh tải riêng khi bấm xem
      txQuery.select("id").where((t: any) => t.evidenceUrl.isNotNull()).all(),
      db.orm.public.Category
        .where((c) => c.userId.eq(userId))
        .orderBy((c) => c.name.asc())
        .all(),
      db.orm.public.Wallet
        .where((w) => w.userId.eq(userId))
        .orderBy((w) => w.createdAt.asc())
        .all(),
      // Số dư đầu kỳ / cuối kỳ theo ví (cùng công thức với /wallets). Toàn thời gian: đầu kỳ = số dư ban đầu.
      period ? walletStatsDb(userId, { before: period.from }) : Promise.resolve(new Map<string, WalletStat>()),
      walletStatsDb(userId, period ? { upTo: period.to } : {}),
      tagsByTransaction(userId),
    ]);

    const opening = computeWalletScopeBalances(rawWallets as any[], statsAtOpen, initialWallet);
    const closing = computeWalletScopeBalances(rawWallets as any[], statsAtClose, initialWallet);
    const withEvidence = new Set((evidenceRows as { id: string }[]).map((r) => r.id));
    transactions = serializeData<any[]>(txs).map((t) => ({ ...t, hasEvidence: withEvidence.has(t.id), labels: labels.byTx.get(t.id) ?? [] }));
    labelNames = labels.tags.map((t) => t.name);
    scopeBalances = {
      opening: opening.scopeBalance,
      closing: closing.scopeBalance,
      creditDebt: closing.scopeKind === "CREDIT" ? 0 : closing.creditDebt,
      scopeKind: closing.scopeKind,
    };
    categories = serializeData(cats);
    wallets = serializeData(rawWallets);
  } catch (err) {
    // Không hiển thị "0 giao dịch" gây hiểu nhầm khi lỗi tải dữ liệu
    console.error("Failed to load transactions:", err);
    loadError = true;
  }
  if (loadError) throw new Error("Không thể tải danh sách giao dịch");

  return (
    <div className="space-y-6 animate-fade-in w-full">
      {/* Header */}
      <PageHeader
        icon={ArrowLeftRight}
        title={pageTitle("/transactions")}
        subtitle={<>{isAllTime
                ? transactions.length >= ALL_TIME_LIMIT
                  ? "Đang hiển thị 2.000 giao dịch gần nhất"
                  : `Tổng cộng ${transactions.length} giao dịch`
                : `${period?.label ?? ""} · ${transactions.filter((t: any) => period && new Date(t.recordedAt).getTime() >= period.from.getTime()).length} giao dịch`}</>}
        actions={
          <Link
            href="/transactions/trash"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <Trash2 size={16} aria-hidden="true" /> Thùng rác
          </Link>
        }
      />

      {/* Transaction List with filters, search, edit & delete */}
      <TransactionList
        // Đổi tháng / năm / ví → tạo mới danh sách: xóa lựa chọn hàng loạt & về trang 1
        // (tránh xóa nhầm các giao dịch đã chọn ở kỳ trước nhưng không còn hiển thị)
        key={`${initialMonth}-${initialYear}-${initialWallet}`}
        initialTransactions={transactions}
        categories={categories}
        wallets={wallets}
        initialMonth={initialMonth}
        initialYear={initialYear}
        initialWallet={initialWallet}
        scopeBalances={scopeBalances}
        labelNames={labelNames}
      />
    </div>
  );
}
