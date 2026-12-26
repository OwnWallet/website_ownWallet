"use client";

import { useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Landmark,
  PieChart,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { CashFlowTrendChart } from "@/components/dashboard/CashFlowTrendChart";
import { SpendingPieChart } from "@/components/dashboard/SpendingPieChart";
import { formatCurrency } from "@/lib/utils";

interface DemoTx {
  id: string;
  day: string;
  note: string;
  type: "INCOME" | "EXPENSE";
  amount: number;
  category: string;
  icon: string;
  color: string;
  wallet: string;
}

const DEMO_CATEGORIES: { name: string; icon: string; color: string; type: "INCOME" | "EXPENSE" }[] = [
  { name: "Ăn uống", icon: "🍜", color: "#ea580c", type: "EXPENSE" },
  { name: "Nhà ở & Tiền trọ", icon: "🏠", color: "#2563eb", type: "EXPENSE" },
  { name: "Di chuyển", icon: "🛵", color: "#0891b2", type: "EXPENSE" },
  { name: "Hóa đơn & Tiện ích", icon: "🧾", color: "#d97706", type: "EXPENSE" },
  { name: "Mua sắm", icon: "🛍️", color: "#e11d48", type: "EXPENSE" },
  { name: "Giải trí & AI", icon: "🎬", color: "#7c3aed", type: "EXPENSE" },
  { name: "Lương chính", icon: "💰", color: "#059669", type: "INCOME" },
  { name: "Freelance / Thưởng", icon: "💼", color: "#0d9488", type: "INCOME" },
];

const INITIAL_TXS: DemoTx[] = [
  { id: "d1", day: "01/12", note: "Lương tháng 12", type: "INCOME", amount: 24_500_000, category: "Lương chính", icon: "💰", color: "#059669", wallet: "Techcombank" },
  { id: "d2", day: "02/12", note: "Tiền thuê căn hộ + phí quản lý", type: "EXPENSE", amount: 6_500_000, category: "Nhà ở & Tiền trọ", icon: "🏠", color: "#2563eb", wallet: "Techcombank" },
  { id: "d3", day: "04/12", note: "Siêu thị WinMart tuần 1", type: "EXPENSE", amount: 1_280_000, category: "Ăn uống", icon: "🍜", color: "#ea580c", wallet: "TPBank" },
  { id: "d4", day: "05/12", note: "Tiền điện + Internet FPT", type: "EXPENSE", amount: 745_000, category: "Hóa đơn & Tiện ích", icon: "🧾", color: "#d97706", wallet: "Techcombank" },
  { id: "d5", day: "07/12", note: "ChatGPT Plus + Spotify", type: "EXPENSE", amount: 569_000, category: "Giải trí & AI", icon: "🎬", color: "#7c3aed", wallet: "Thẻ VIB" },
  { id: "d6", day: "09/12", note: "Đổ xăng + Grab đi gặp khách", type: "EXPENSE", amount: 420_000, category: "Di chuyển", icon: "🛵", color: "#0891b2", wallet: "TPBank" },
  { id: "d7", day: "12/12", note: "Dự án thiết kế UI cuối tuần", type: "INCOME", amount: 4_800_000, category: "Freelance / Thưởng", icon: "💼", color: "#0d9488", wallet: "TPBank" },
  { id: "d8", day: "14/12", note: "Ăn tối nhóm bạn + cà phê", type: "EXPENSE", amount: 890_000, category: "Ăn uống", icon: "🍜", color: "#ea580c", wallet: "Tiền mặt" },
  { id: "d9", day: "18/12", note: "Mua tai nghe chống ồn", type: "EXPENSE", amount: 2_350_000, category: "Mua sắm", icon: "🛍️", color: "#e11d48", wallet: "Thẻ VIB" },
  { id: "d10", day: "21/12", note: "Cơm trưa văn phòng tuần 3", type: "EXPENSE", amount: 640_000, category: "Ăn uống", icon: "🍜", color: "#ea580c", wallet: "TPBank" },
];

const DEMO_BUDGETS = [
  { category: "Ăn uống", icon: "🍜", limit: 4_500_000, color: "#ea580c" },
  { category: "Nhà ở & Tiền trọ", icon: "🏠", limit: 6_500_000, color: "#2563eb" },
  { category: "Mua sắm", icon: "🛍️", limit: 2_000_000, color: "#e11d48" },
  { category: "Di chuyển", icon: "🛵", limit: 1_200_000, color: "#0891b2" },
  { category: "Giải trí & AI", icon: "🎬", limit: 1_000_000, color: "#7c3aed" },
];

const DEMO_GOALS = [
  { name: "Quỹ dự phòng 6 tháng", saved: 68_000_000, target: 90_000_000, icon: "🛡️", pace: "Đúng tiến độ · 3,7tr/tháng" },
  { name: "Du lịch Nhật Bản 2027", saved: 24_500_000, target: 45_000_000, icon: "✈️", pace: "Cần 2,6tr/tháng để kịp tháng 8" },
];

const DEMO_INVESTMENTS = [
  { name: "FPT (HOSE)", value: 46_200_000, cost: 39_000_000, tag: "Cổ phiếu" },
  { name: "Vàng nhẫn 9999 (4 chỉ)", value: 34_400_000, cost: 28_600_000, tag: "Vàng" },
  { name: "Sổ tiết kiệm 6 tháng (5,6%/năm)", value: 50_000_000, cost: 50_000_000, tag: "Tiết kiệm" },
];

const HISTORY_TREND = [
  { month: "T7", income: 25_000_000, expense: 14_800_000 },
  { month: "T8", income: 27_200_000, expense: 16_100_000 },
  { month: "T9", income: 24_500_000, expense: 13_900_000 },
  { month: "T10", income: 28_400_000, expense: 15_400_000 },
  { month: "T11", income: 26_100_000, expense: 14_200_000 },
];

type DemoTab = "overview" | "transactions" | "budgets" | "wealth";

export function DemoSandbox() {
  const [tab, setTab] = useState<DemoTab>("overview");
  const [txs, setTxs] = useState<DemoTx[]>(INITIAL_TXS);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "INCOME" | "EXPENSE">("ALL");

  // Form thêm thử giao dịch
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [type, setType] = useState<"EXPENSE" | "INCOME">("EXPENSE");
  const [catName, setCatName] = useState("Ăn uống");

  const stats = useMemo(() => {
    const income = txs.filter((t) => t.type === "INCOME").reduce((s, t) => s + t.amount, 0);
    const expense = txs.filter((t) => t.type === "EXPENSE").reduce((s, t) => s + t.amount, 0);
    const net = income - expense;
    const cashBalance = 36_400_000 + net;
    const investValue = DEMO_INVESTMENTS.reduce((s, i) => s + i.value, 0);
    const cardDebt = 2_919_000;
    const netWorth = cashBalance + investValue - cardDebt;

    const byCat = new Map<string, { name: string; value: number; color: string; icon: string }>();
    for (const t of txs) {
      if (t.type !== "EXPENSE") continue;
      const cur = byCat.get(t.category);
      if (cur) cur.value += t.amount;
      else byCat.set(t.category, { name: t.category, value: t.amount, color: t.color, icon: t.icon });
    }
    const pie = [...byCat.values()].sort((a, b) => b.value - a.value);
    const trend = [...HISTORY_TREND, { month: "T12", income, expense }];
    return { income, expense, net, cashBalance, investValue, cardDebt, netWorth, pie, trend, byCat };
  }, [txs]);

  const filteredTxs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return txs.filter((t) => {
      if (typeFilter !== "ALL" && t.type !== typeFilter) return false;
      if (q && !t.note.toLowerCase().includes(q) && !t.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [txs, search, typeFilter]);

  function handleAddDemoTx(e: React.FormEvent) {
    e.preventDefault();
    const numeric = Number(amount.replace(/[^\d]/g, ""));
    if (!numeric || numeric <= 0) return;
    const cat = DEMO_CATEGORIES.find((c) => c.name === catName) ?? DEMO_CATEGORIES[0];
    setTxs((prev) => [
      {
        id: `demo-${Date.now()}`,
        day: "Hôm nay",
        note: note.trim() || cat.name,
        type,
        amount: numeric,
        category: cat.name,
        icon: cat.icon,
        color: cat.color,
        wallet: "TPBank",
      },
      ...prev,
    ]);
    setNote("");
    setAmount("");
  }

  const availableCats = DEMO_CATEGORIES.filter((c) => c.type === type);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Banner dùng thử */}
      <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-950">
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-orange-600 shrink-0" />
            <span>
              <strong>Chế độ dùng thử tương tác</strong> — dữ liệu minh họa chỉ chạy trên trình duyệt, không lưu lên máy chủ.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTxs(INITIAL_TXS)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-white hover:bg-amber-100 font-semibold cursor-pointer"
            >
              <RotateCcw size={12} /> Đặt lại mẫu
            </button>
            <Link
              href="/login"
              className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-primary text-primary-foreground font-semibold hover:bg-primary/90"
            >
              Đăng nhập dùng thật <ArrowRight size={12} />
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 sm:px-6 py-6 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-3">
            <Image src="/logo-transparent.png" alt="OwnWallet" width={150} height={44} className="h-9 w-auto" priority />
            <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 border border-orange-200">
              Demo
            </span>
          </Link>

          <nav aria-label="Phân hệ dùng thử" className="flex flex-wrap gap-1.5 bg-card border border-border p-1 rounded-xl">
            {(
              [
                ["overview", "Tổng quan", PieChart],
                ["transactions", `Giao dịch (${txs.length})`, ArrowUpRight],
                ["budgets", "Ngân sách & Mục tiêu", Target],
                ["wealth", "Tài sản & Đầu tư", TrendingUp],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  tab === key
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted"
                }`}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </nav>
        </header>

        {/* 4 KPI cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="card p-4 space-y-1">
            <p className="text-xs text-muted-foreground font-medium">Tài sản ròng</p>
            <p className="text-2xl font-black tabular-nums text-foreground">{formatCurrency(stats.netWorth)}</p>
            <p className="text-xs text-emerald-700 font-semibold">Đã trừ dư nợ thẻ {formatCurrency(stats.cardDebt)}</p>
          </div>
          <div className="card p-4 space-y-1">
            <p className="text-xs text-muted-foreground font-medium">Thu nhập tháng</p>
            <p className="text-2xl font-black tabular-nums text-emerald-700">{formatCurrency(stats.income)}</p>
            <p className="text-xs text-muted-foreground">Lương + Freelance</p>
          </div>
          <div className="card p-4 space-y-1">
            <p className="text-xs text-muted-foreground font-medium">Chi tiêu thực</p>
            <p className="text-2xl font-black tabular-nums text-rose-700">{formatCurrency(stats.expense)}</p>
            <p className="text-xs text-muted-foreground">
              Tỷ lệ tiết kiệm {stats.income > 0 ? Math.max(0, Math.round((stats.net / stats.income) * 100)) : 0}%
            </p>
          </div>
          <div className="card p-4 space-y-1">
            <p className="text-xs text-muted-foreground font-medium">Thặng dư tháng</p>
            <p className={`text-2xl font-black tabular-nums ${stats.net >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
              {stats.net >= 0 ? "+" : ""}
              {formatCurrency(stats.net)}
            </p>
            <p className="text-xs text-muted-foreground">Thử thêm giao dịch để thấy số thay đổi ngay</p>
          </div>
        </section>

        {/* Thanh thêm nhanh giao dịch thử */}
        <form onSubmit={handleAddDemoTx} className="card p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-foreground flex items-center gap-1.5">
              <Plus size={15} className="text-primary" /> Ghi thử giao dịch mới (cập nhật biểu đồ ngay lập tức)
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <select
              aria-label="Loại giao dịch"
              value={type}
              onChange={(e) => {
                const next = e.target.value as "EXPENSE" | "INCOME";
                setType(next);
                const first = DEMO_CATEGORIES.find((c) => c.type === next);
                if (first) setCatName(first.name);
              }}
              className="sm:col-span-2 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs font-semibold"
            >
              <option value="EXPENSE">Chi tiêu</option>
              <option value="INCOME">Thu nhập</option>
            </select>
            <select
              aria-label="Danh mục"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="sm:col-span-3 bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs"
            >
              {availableCats.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.icon} {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="Số tiền (VD: 150000)"
              required
              className="sm:col-span-3 bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs tabular-nums"
            />
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú (VD: Cà phê sáng)"
              className="sm:col-span-3 bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs"
            />
            <button type="submit" className="sm:col-span-1 btn-primary py-2 px-3 text-xs font-semibold cursor-pointer">
              Thêm
            </button>
          </div>
        </form>

        {tab === "overview" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 card p-5 space-y-3">
              <h3 className="text-base font-bold text-foreground">Xu hướng Thu / Chi 6 tháng</h3>
              <CashFlowTrendChart data={stats.trend} />
            </div>
            <div className="lg:col-span-5 card p-5 space-y-3">
              <h3 className="text-base font-bold text-foreground">Cơ cấu chi tiêu theo danh mục</h3>
              <SpendingPieChart data={stats.pie} totalExpense={stats.expense} />
            </div>
          </div>
        )}

        {tab === "transactions" && (
          <div className="card p-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[200px]">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm theo ghi chú hoặc danh mục..."
                  className="w-full pl-8 pr-3 py-2 bg-elevated border border-border-strong rounded-lg text-xs"
                />
              </div>
              <div className="flex gap-1.5">
                {(["ALL", "EXPENSE", "INCOME"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTypeFilter(t)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      typeFilter === t ? "bg-primary text-primary-foreground" : "bg-elevated text-muted-foreground"
                    }`}
                  >
                    {t === "ALL" ? "Tất cả" : t === "EXPENSE" ? "Chi tiêu" : "Thu nhập"}
                  </button>
                ))}
              </div>
            </div>

            <ul className="divide-y divide-border">
              {filteredTxs.map((tx) => (
                <li key={tx.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-elevated flex items-center justify-center text-base shrink-0">
                      {tx.icon}
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold text-foreground truncate">{tx.note}</p>
                      <p className="text-xs text-muted-foreground">
                        {tx.day} · {tx.category} · {tx.wallet}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 font-bold tabular-nums shrink-0">
                    {tx.type === "INCOME" ? (
                      <ArrowDownLeft size={14} className="text-emerald-600" />
                    ) : (
                      <ArrowUpRight size={14} className="text-rose-600" />
                    )}
                    <span className={tx.type === "INCOME" ? "text-emerald-700" : "text-rose-700"}>
                      {tx.type === "INCOME" ? "+" : "−"}
                      {formatCurrency(tx.amount)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {tab === "budgets" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card p-5 space-y-4">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Wallet size={16} className="text-primary" /> Hạn mức ngân sách tháng
              </h3>
              <div className="space-y-4">
                {DEMO_BUDGETS.map((b) => {
                  const spent = stats.byCat.get(b.category)?.value ?? 0;
                  const pct = Math.min(100, Math.round((spent / b.limit) * 100));
                  const over = spent > b.limit;
                  return (
                    <div key={b.category} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-foreground">
                          {b.icon} {b.category}
                        </span>
                        <span className={`font-bold tabular-nums ${over ? "text-rose-700" : "text-foreground"}`}>
                          {formatCurrency(spent)} / {formatCurrency(b.limit)} ({Math.round((spent / b.limit) * 100)}%)
                        </span>
                      </div>
                      <div className="h-2.5 rounded-full bg-elevated overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: over ? "#e11d48" : b.color }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card p-5 space-y-4">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Target size={16} className="text-primary" /> Mục tiêu tiết kiệm
              </h3>
              <div className="space-y-4">
                {DEMO_GOALS.map((g) => {
                  const pct = Math.round((g.saved / g.target) * 100);
                  return (
                    <div key={g.name} className="p-4 rounded-xl bg-elevated/60 border border-border space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-bold text-foreground">
                          {g.icon} {g.name}
                        </p>
                        <span className="text-xs font-bold text-primary tabular-nums">{pct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-white overflow-hidden">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="tabular-nums font-medium">
                          {formatCurrency(g.saved)} / {formatCurrency(g.target)}
                        </span>
                        <span>{g.pace}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {tab === "wealth" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card p-5 space-y-4">
              <h3 className="text-base font-bold flex items-center gap-2">
                <Landmark size={16} className="text-primary" /> Ví & Thẻ tín dụng
              </h3>
              <ul className="divide-y divide-border text-sm">
                <li className="flex justify-between py-2.5">
                  <span className="font-medium">Techcombank (Chính)</span>
                  <span className="font-bold tabular-nums">{formatCurrency(stats.cashBalance * 0.62)}</span>
                </li>
                <li className="flex justify-between py-2.5">
                  <span className="font-medium">TPBank (Chi tiêu)</span>
                  <span className="font-bold tabular-nums">{formatCurrency(stats.cashBalance * 0.31)}</span>
                </li>
                <li className="flex justify-between py-2.5">
                  <span className="font-medium">Tiền mặt</span>
                  <span className="font-bold tabular-nums">{formatCurrency(stats.cashBalance * 0.07)}</span>
                </li>
                <li className="flex justify-between py-2.5">
                  <span className="font-medium">Thẻ tín dụng VIB (Hạn mức 40tr)</span>
                  <span className="font-bold tabular-nums text-rose-700">−{formatCurrency(stats.cardDebt)}</span>
                </li>
              </ul>
            </div>

            <div className="card p-5 space-y-4">
              <h3 className="text-base font-bold flex items-center gap-2">
                <TrendingUp size={16} className="text-primary" /> Danh mục đầu tư & Sổ tiết kiệm
              </h3>
              <ul className="divide-y divide-border text-sm">
                {DEMO_INVESTMENTS.map((inv) => {
                  const pnl = inv.value - inv.cost;
                  const pct = ((pnl / inv.cost) * 100).toFixed(1);
                  return (
                    <li key={inv.name} className="flex items-center justify-between gap-3 py-2.5">
                      <div>
                        <p className="font-semibold text-foreground">{inv.name}</p>
                        <p className="text-xs text-muted-foreground">{inv.tag}</p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="font-bold text-foreground">{formatCurrency(inv.value)}</p>
                        <p className="text-xs font-semibold text-emerald-700">
                          +{formatCurrency(pnl)} (+{pct}%)
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
