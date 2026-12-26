"use client";

import { useState } from "react";
import { formatCurrency, formatDate, formatMetric, formatRelativeTime, toVNDateInputValue } from "@/lib/utils";
import { updateCurrentPrice, addInvestLog, deleteInvestIncome, deleteInvestment } from "@/actions/investments";
import { Coins, Trash2, PlusCircle, History, Edit3, X, ArrowDownRight, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { EditInvestmentDialog, InvestIncomeDialog } from "./investment-forms";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import { FitAmount } from "@/components/ui/fit-amount";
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

const tradeField =
  "w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground";

interface InvestLog {
  id: string;
  action: "BUY" | "SELL";
  quantity: string | number | { toString: () => string };
  price: string | number | { toString: () => string };
  txId?: string | null;
  realizedPnl?: string | number | { toString: () => string } | null;
  recordedAt: any;
}

interface InvestIncome {
  id: string;
  kind: string;
  amount: any;
  quantity: any;
  recordedAt: any;
}

interface Investment {
  id: string;
  name: string;
  ticker: string | null;
  assetType?: string | null;
  exchange?: string | null;
  targetPrice?: string | number | { toString: () => string } | null;
  note?: string | null;
  quantity: string | number | { toString: () => string };
  buyPrice: string | number | { toString: () => string };
  currentPrice: string | number | { toString: () => string } | null;
  boughtAt: any;
  updatedAt: any;
  priceSource?: string | null;
  priceUpdatedAt?: any;
  logs: InvestLog[];
  incomes: InvestIncome[];
}

function getAssetTypeBadge(type?: string | null) {
  switch (type) {
    case "STOCK":
      return { label: "📈 Cổ phiếu", bg: "bg-blue-50 text-blue-700 border-blue-200" };
    case "CRYPTO":
      return { label: "🪙 Crypto", bg: "bg-amber-50 text-amber-700 border-amber-200" };
    case "GOLD":
      return { label: "🥇 Vàng", bg: "bg-yellow-50 text-yellow-800 border-yellow-300" };
    case "FUND":
      return { label: "📊 Quỹ / ETF", bg: "bg-purple-50 text-purple-700 border-purple-200" };
    case "REAL_ESTATE":
      return { label: "🏢 BĐS", bg: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    case "BOND":
      return { label: "📜 Trái phiếu", bg: "bg-indigo-50 text-indigo-700 border-indigo-200" };
    case "SAVINGS":
      return { label: "🏦 Tiền gửi", bg: "bg-teal-50 text-teal-700 border-teal-200" };
    default:
      return type ? { label: type, bg: "bg-slate-50 text-slate-700 border-slate-200" } : null;
  }
}

export function InvestmentCard({
  inv,
  wallets = [],
  selected,
  onToggleSelect,
}: {
  inv: Investment;
  wallets?: any[];
  selected?: boolean;
  onToggleSelect?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<"view" | "price" | "trade" | "logs">("view");
  const [loading, setLoading] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [removeWalletTx, setRemoveWalletTx] = useState(false);
  const [tradeAction, setTradeAction] = useState<"BUY" | "SELL">("SELL");
  const [tradeQty, setTradeQty] = useState<string>("");
  const [tradePrice, setTradePrice] = useState<string>("");
  const [tradeFee, setTradeFee] = useState(0);
  const [tradeTax, setTradeTax] = useState(0);
  const [dialog, setDialog] = useState<"edit" | "income" | null>(null);
  const tradeGross = Number(tradeQty) * (Number(tradePrice) || Number(inv.currentPrice) || Number(inv.buyPrice));
  const tradeNet = tradeAction === "SELL" ? tradeGross - tradeFee - tradeTax : tradeGross + tradeFee;

  const quantity = Number(inv.quantity);
  const buyPrice = Number(inv.buyPrice);
  const currentPrice = Number(inv.currentPrice) || buyPrice;
  const targetPrice = inv.targetPrice ? Number(inv.targetPrice) : null;
  const invested = buyPrice * quantity;
  const current = currentPrice * quantity;
  const pnl = current - invested;
  const pnlPercent = invested > 0 ? (pnl / invested) * 100 : 0;
  const isPos = pnl >= 0;

  const assetBadge = getAssetTypeBadge(inv.assetType);

  return (
    <div className={`card min-w-0 space-y-4 flex flex-col justify-between group transition-colors ${selected ? "ring-2 ring-primary/50 bg-primary/5" : ""}`}>
      <div>
        {/* Card Header */}
        <div className="flex justify-between items-start gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            {onToggleSelect && (
              <input
                type="checkbox"
                className="w-4 h-4 rounded border-border-strong text-primary focus:ring-primary/30 cursor-pointer accent-primary mt-1 shrink-0"
                checked={!!selected}
                onChange={onToggleSelect}
                title="Chọn khoản đầu tư này"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                {assetBadge && (
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${assetBadge.bg}`}>
                    {assetBadge.label}
                  </span>
                )}
                {inv.exchange && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    🏛️ {inv.exchange}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <h3 className="font-bold text-lg text-foreground break-words min-w-0">{inv.name}</h3>
                {inv.ticker && (
                  <span className="text-xs px-2 py-0.5 bg-elevated rounded-md text-muted-foreground border border-border font-bold shrink-0">
                    {inv.ticker}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <span className={`text-sm font-extrabold ${isPos ? "text-income" : "text-expense"}`}>
                  {pnl > 0 ? "+" : ""}{formatCurrency(pnl)} ({formatMetric(pnlPercent)}%)
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setDialog("edit")}
              title="Sửa tài sản"
              aria-label={`Sửa tài sản ${inv.name}`}
              className="p-1.5 rounded text-muted hover:text-foreground hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <Edit3 size={14} />
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              title="Xóa tài sản"
              aria-label={`Xóa tài sản ${inv.name}`}
              className="p-1.5 rounded text-muted hover:text-danger hover:bg-danger/10 transition-colors cursor-pointer"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>

        {/* Quantities & Prices */}
        <div className="grid grid-cols-2 gap-3 text-xs mt-3 p-3 bg-elevated/60 rounded-xl border border-border">
          <div className="min-w-0">
            <p className="text-muted-foreground truncate">Đang nắm giữ</p>
            <p className="font-bold text-sm text-foreground"><FitAmount>{quantity.toLocaleString("vi-VN")}</FitAmount></p>
          </div>
          <div className="min-w-0">
            <p className="text-muted-foreground truncate">Giá mua TB</p>
            <p className="font-bold text-sm text-foreground"><FitAmount>{formatCurrency(buyPrice)}</FitAmount></p>
          </div>
          <div className="min-w-0">
            <p className="text-muted-foreground truncate">Giá thị trường</p>
            <p className="font-bold text-sm text-orange-600"><FitAmount>{formatCurrency(currentPrice)}</FitAmount></p>
          </div>
          <div className="min-w-0">
            <p className="text-muted-foreground truncate">Tổng giá trị</p>
            <p className="font-extrabold text-sm text-foreground"><FitAmount>{formatCurrency(current)}</FitAmount></p>
          </div>
        </div>

        {/* Target price & Note if available */}
        {(targetPrice || inv.note) && (
          <div className="mt-2.5 pt-2 border-t border-dashed border-border space-y-1 text-xs">
            {targetPrice && (
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-muted-foreground">
                <span>🎯 Giá mục tiêu:</span>
                <span className="font-bold text-foreground">
                  {formatCurrency(targetPrice)}
                  {currentPrice > 0 && (
                    <span className="ml-1 text-[11px] font-normal text-emerald-600">
                      ({formatMetric(((targetPrice - currentPrice) / currentPrice) * 100)}% nữa)
                    </span>
                  )}
                </span>
              </div>
            )}
            {inv.note && (
              <p className="text-[11px] text-muted-foreground italic truncate" title={inv.note}>
                📝 {inv.note}
              </p>
            )}
          </div>
        )}

        {/* Action Tabs Toolbar */}
        <div className="flex flex-wrap gap-1.5 mt-3 pt-2 border-t border-border-strong text-xs">
          <button
            onClick={() => setActiveTab(activeTab === "price" ? "view" : "price")}
            className={`flex-1 py-1.5 px-2 rounded flex items-center justify-center gap-1 transition-colors cursor-pointer ${
              activeTab === "price" ? "bg-primary text-white font-medium" : "bg-elevated text-muted hover:text-foreground"
            }`}
          >
            <Edit3 size={12} />
            <span>Cập nhật giá</span>
          </button>
          <button
            onClick={() => setActiveTab(activeTab === "trade" ? "view" : "trade")}
            className={`flex-1 py-1.5 px-2 rounded flex items-center justify-center gap-1 transition-colors cursor-pointer ${
              activeTab === "trade" ? "bg-primary text-white font-medium" : "bg-elevated text-muted hover:text-foreground"
            }`}
          >
            <PlusCircle size={12} />
            <span>Mua/Bán</span>
          </button>
          <button
            type="button"
            onClick={() => setDialog("income")}
            className="flex-1 py-1.5 px-2 rounded flex items-center justify-center gap-1 transition-colors cursor-pointer bg-elevated text-muted hover:text-foreground"
          >
            <Coins size={12} />
            <span>Cổ tức</span>
          </button>
          {inv.logs.length + inv.incomes.length > 0 && (
            <button
              onClick={() => setActiveTab(activeTab === "logs" ? "view" : "logs")}
              className={`py-1.5 px-2 rounded flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                activeTab === "logs" ? "bg-primary text-white font-medium" : "bg-elevated text-muted hover:text-foreground"
              }`}
              title="Lịch sử giao dịch"
            >
              <History size={12} />
              <span>{inv.logs.length + inv.incomes.length}</span>
            </button>
          )}
        </div>

        {/* Tab content: Price update */}
        {activeTab === "price" && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLoading(true);
              try {
                const fd = new FormData(e.currentTarget);
                const res = await updateCurrentPrice(inv.id, fd);
                if ((res as any)?.error) {
                  toast.error("Giá thị trường không hợp lệ");
                } else {
                  toast.success(`Đã cập nhật giá thị trường cho ${inv.name}`);
                  setActiveTab("view");
                }
              } finally {
                setLoading(false);
              }
            }}
            className="mt-3 p-3 bg-elevated rounded-lg border border-border-strong animate-fade-in space-y-2"
          >
            <div className="flex justify-between items-center text-xs font-semibold text-muted">
              <span>Cập nhật giá hiện tại</span>
              <button type="button" onClick={() => setActiveTab("view")} className="text-muted hover:text-foreground cursor-pointer">
                <X size={12} />
              </button>
            </div>
            <div className="flex gap-2 items-center">
              <SmartCurrencyInput
                name="currentPrice"
                defaultValue={currentPrice}
                allowDecimals
                placeholder="Giá thị trường..."
                containerClassName="flex-1"
                className="w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 text-foreground"
                required
              />
              <button
                type="submit"
                disabled={loading}
                className="btn-primary py-1.5 px-3 text-xs whitespace-nowrap cursor-pointer"
              >
                {loading ? "..." : "Lưu"}
              </button>
            </div>
          </form>
        )}

        {/* Tab content: Trade Buy/Sell */}
        {activeTab === "trade" && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setLoading(true);
              try {
                const fd = new FormData(e.currentTarget);
                const res: any = await addInvestLog(inv.id, fd);
                if (res?.error) {
                  toast.error(typeof res.error === "string" ? res.error : "Không thể thực hiện giao dịch");
                } else {
                  if (res.action === "SELL") {
                    if (res.walletName) {
                      toast.success(
                        `Đã bán thành công ${Number(res.quantity).toLocaleString("vi-VN")} ${inv.name}! Số tiền ${formatCurrency(res.totalAmount)} đã được chuyển vào tài khoản "${res.walletName}" và cập nhật lại các thông số.`
                      );
                    } else {
                      toast.success(
                        `Đã bán ${Number(res.quantity).toLocaleString("vi-VN")} ${inv.name} (+${formatCurrency(res.totalAmount)}). Đã cập nhật lại thông số danh mục!`
                      );
                    }
                  } else {
                    toast.success(
                      `Đã mua thêm ${Number(res.quantity).toLocaleString("vi-VN")} ${inv.name}! Đã cập nhật lại giá vốn và số lượng.`
                    );
                  }
                  setActiveTab("view");
                }
              } catch (err: any) {
                toast.error(err?.message || "Đã xảy ra lỗi khi thực hiện giao dịch");
              } finally {
                setLoading(false);
              }
            }}
            className="mt-3 p-3 bg-elevated rounded-lg border border-border-strong animate-fade-in space-y-2.5"
          >
            <div className="flex justify-between items-center text-xs font-semibold text-muted">
              <span className="flex items-center gap-1">
                {tradeAction === "SELL" ? (
                  <span className="text-rose-600 flex items-center gap-1 font-bold">
                    <ArrowDownRight size={13} /> Bán tài sản
                  </span>
                ) : (
                  <span className="text-emerald-600 flex items-center gap-1 font-bold">
                    <ArrowUpRight size={13} /> Mua thêm tài sản
                  </span>
                )}
              </span>
              <button type="button" onClick={() => setActiveTab("view")} className="text-muted hover:text-foreground cursor-pointer">
                <X size={12} />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <div className="min-w-0">
                <label className="block text-[10px] text-muted-foreground font-semibold mb-1">Loại lệnh</label>
                <select
                  name="action"
                  value={tradeAction}
                  onChange={(e) => setTradeAction(e.target.value as "BUY" | "SELL")}
                  className="w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground font-medium"
                >
                  <option value="SELL">🔴 Bán bớt</option>
                  <option value="BUY">🟢 Mua thêm</option>
                </select>
              </div>

              <div className="min-w-0">
                <label className="block text-[10px] text-muted-foreground font-semibold mb-1">
                  Số lượng {tradeAction === "SELL" && <span className="text-rose-500 font-normal">({quantity.toLocaleString("vi-VN")})</span>}
                </label>
                <input
                  type="number"
                  name="quantity"
                  value={tradeQty}
                  onChange={(e) => setTradeQty(e.target.value)}
                  placeholder="SL..."
                  step="any"
                  min="0.00000001"
                  max={tradeAction === "SELL" ? quantity : undefined}
                  className="w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                  required
                />
              </div>

              <div className="min-w-0">
                <label className="block text-[10px] text-muted-foreground font-semibold mb-1">Giá khớp</label>
                <SmartCurrencyInput
                  name="price"
                  defaultValue={currentPrice}
                  allowDecimals
                  placeholder="Giá khớp..."
                  onChangeValue={(val) => setTradePrice(String(val))}
                  containerClassName="w-full"
                  className="w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 text-foreground"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
              <div className="min-w-0">
                <label htmlFor={`fee-${inv.id}`} className="block text-xs text-muted-foreground font-semibold mb-1">Phí (₫)</label>
                <SmartCurrencyInput id={`fee-${inv.id}`} name="feeAmount" value={tradeFee || undefined} onChangeValue={setTradeFee} placeholder="0" containerClassName="w-full" className={tradeField} />
              </div>
              {tradeAction === "SELL" && (
                <div className="min-w-0">
                  <label htmlFor={`tax-${inv.id}`} className="block text-xs text-muted-foreground font-semibold mb-1">Thuế (₫)</label>
                  <SmartCurrencyInput id={`tax-${inv.id}`} name="taxAmount" value={tradeTax || undefined} onChangeValue={setTradeTax} placeholder="0" containerClassName="w-full" className={tradeField} />
                </div>
              )}
              <div className="min-w-0">
                <label htmlFor={`date-${inv.id}`} className="block text-xs text-muted-foreground font-semibold mb-1">Ngày khớp</label>
                <input id={`date-${inv.id}`} type="date" name="recordedAt" required max={toVNDateInputValue()} defaultValue={toVNDateInputValue()} className={tradeField} />
              </div>
            </div>

            {/* Chọn tài khoản liên kết khi Mua thêm hoặc Bán */}
            {wallets.length > 0 && (
              <div className="pt-1">
                <label className="block text-[11px] font-semibold text-muted-foreground mb-1">
                  {tradeAction === "SELL"
                    ? "💳 Chuyển tiền bán về tài khoản:"
                    : "💳 Trích tiền mua từ tài khoản:"}
                </label>
                <select
                  name="walletId"
                  className="w-full bg-background border border-border-strong rounded px-2.5 py-1.5 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                >
                  <option value="">
                    {tradeAction === "SELL"
                      ? "-- Không chuyển vào tài khoản (chỉ ghi sổ) --"
                      : "-- Không trừ tài khoản (chỉ ghi sổ) --"}
                  </option>
                  {wallets.map((w: any) => (
                    <option key={w.id} value={w.id}>
                      {w.name} {w.currentBalance !== undefined ? `(${formatCurrency(w.currentBalance)})` : ""}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-muted-foreground mt-1">
                  {tradeAction === "SELL"
                    ? "Tiền bán sẽ được tự động cộng vào tài khoản được chọn."
                    : "Chi phí mua thêm sẽ được tự động khấu trừ khỏi tài khoản được chọn."}
                </p>
              </div>
            )}

            {/* Preview số tiền ước tính */}
            {tradeQty && Number(tradeQty) > 0 && (
              <div className="p-2 rounded-lg bg-slate-50 border border-border text-xs flex flex-wrap justify-between items-center gap-x-2 gap-y-0.5">
                <span className="text-muted-foreground">
                  {tradeAction === "SELL" ? "Tiền thu về ước tính:" : "Tổng chi phí mua:"}
                </span>
                <span className={`font-bold ${tradeAction === "SELL" ? "text-emerald-600" : "text-foreground"}`}>
                  {tradeAction === "SELL" ? "+" : "-"}
                  {formatCurrency(tradeNet)}
                </span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full btn-primary py-2 text-xs flex justify-center cursor-pointer font-semibold"
            >
              {loading ? "Đang xử lý..." : tradeAction === "SELL" ? "Xác nhận bán" : "Xác nhận mua thêm"}
            </button>
          </form>
        )}

        {/* Tab content: Logs history */}
        {activeTab === "logs" && (
          <div className="mt-3 p-3 bg-elevated rounded-lg border border-border-strong animate-fade-in space-y-2">
            <div className="flex justify-between items-center text-xs font-semibold text-muted">
              <span>Lịch sử lệnh khớp</span>
              <button type="button" onClick={() => setActiveTab("view")} className="text-muted hover:text-foreground cursor-pointer">
                <X size={12} />
              </button>
            </div>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {inv.logs.map((log) => (
                <div key={log.id} className="flex justify-between items-center gap-2 text-xs py-1 border-b border-border/50 last:border-0">
                  <span
                    className={`font-semibold px-1.5 py-0.5 rounded text-[10px] ${
                      log.action === "BUY" ? "bg-income/10 text-income" : "bg-warning/10 text-warning"
                    }`}
                  >
                    {log.action === "BUY" ? "MUA" : "BÁN"}
                  </span>
                  <span className="text-foreground min-w-0 truncate">
                    {Number(log.quantity).toLocaleString("vi-VN")} @ {formatCurrency(Number(log.price))}
                    {log.realizedPnl != null && (
                      <span className={`ml-1 font-semibold ${Number(log.realizedPnl) >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                        ({Number(log.realizedPnl) >= 0 ? "lãi " : "lỗ "}
                        {formatCurrency(Math.abs(Number(log.realizedPnl)))})
                      </span>
                    )}
                  </span>
                  <span className="text-muted text-[10px] shrink-0">{formatDate(log.recordedAt)}</span>
                </div>
              ))}
              {inv.incomes.map((i) => (
                <div key={i.id} className="flex justify-between items-center gap-2 text-xs py-1 border-b border-border/50 last:border-0">
                  <span className="font-semibold text-teal-700">Cổ tức</span>
                  <span className="min-w-0 truncate">
                    {i.kind === "CASH" ? `+${formatCurrency(Number(i.amount))}` : `+${Number(i.quantity).toLocaleString("vi-VN")} đơn vị`}
                  </span>
                  <span className="text-muted text-[10px] shrink-0">{formatDate(i.recordedAt)}</span>
                  <button
                    type="button"
                    aria-label="Xóa khoản cổ tức"
                    disabled={loading}
                    onClick={async () => {
                      setLoading(true);
                      const res = await deleteInvestIncome(i.id);
                      setLoading(false);
                      if (res.error) toast.error(res.error);
                      else toast.success("Đã xóa khoản cổ tức");
                    }}
                    className="p-1 text-muted hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] text-muted text-center pt-2 border-t border-border">
        {inv.priceUpdatedAt ? `Giá cập nhật ${formatRelativeTime(inv.priceUpdatedAt)}` : `Sửa ${formatRelativeTime(inv.updatedAt)}`}
      </p>
      {dialog === "edit" && <EditInvestmentDialog inv={inv} onClose={() => setDialog(null)} />}
      {dialog === "income" && <InvestIncomeDialog inv={inv} wallets={wallets} onClose={() => setDialog(null)} />}

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-rose-600">Xác nhận xóa tài sản đầu tư</AlertDialogTitle>
            <AlertDialogDescription>
              Bạn có chắc chắn muốn xóa &ldquo;{inv.name}&rdquo; khỏi danh mục đầu tư? Hành động này không thể hoàn tác.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-start gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="w-4 h-4 mt-0.5 accent-primary cursor-pointer shrink-0"
              checked={removeWalletTx}
              onChange={(e) => setRemoveWalletTx(e.target.checked)}
            />
            <span>
              Xóa luôn giao dịch ví khi mua/bán (hoàn lại số dư ví)
              <span className="block text-xs text-muted">
                Chỉ áp dụng cho lệnh đã liên kết với ví. Bỏ chọn nếu tiền thực sự đã chi/thu.
              </span>
            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setShowDeleteConfirm(false)}>Hủy bỏ</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={async () => {
                const res = await deleteInvestment(inv.id, { removeWalletTx });
                if ((res as any)?.error) {
                  toast.error(String((res as any).error));
                } else {
                  const removed = (res as any).txRemoved ?? 0;
                  toast.success(`Đã xóa tài sản "${inv.name}"${removed ? `. ${removed} giao dịch ví đã chuyển vào Thùng rác` : ""}`);
                }
                setShowDeleteConfirm(false);
              }}
            >
              Xóa tài sản
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
