"use client";

import { useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { createInvestment } from "@/actions/investments";
import { formatCurrency, toVNDateInputValue } from "@/lib/utils";
import { ASSET_TYPES } from "@/lib/asset-types";
import { PriceSourceSelect } from "./investment-forms";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";

const POPULAR_EXCHANGES = [
  "HOSE",
  "HNX",
  "UPCOM",
  "TCBS",
  "SSI",
  "VPS",
  "VNDIRECT",
  "Binance",
  "OKX",
  "Bybit",
  "SJC",
  "DOJI",
  "PNJ",
  "Bảo Tín Minh Châu",
  "Fmarket",
  "Dragon Capital",
  "VinaCapital",
];

export function AddInvestmentForm({ wallets = [] }: { wallets?: any[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isPending] = useTransition();
  const [assetType, setAssetType] = useState("STOCK");

  const isBusy = loading || isPending;

  if (!isOpen) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          className="btn-primary py-2.5 px-5 text-sm flex items-center gap-2 cursor-pointer shadow-sm hover:opacity-95"
        >
          <Plus size={16} />
          <span>Thêm tài sản đầu tư mới</span>
        </button>
      </div>
    );
  }

  return (
    <div className="card bg-card border border-border shadow-md rounded-2xl p-5 sm:p-6 animate-fade-in">
      <datalist id="popular-exchanges">
        {POPULAR_EXCHANGES.map((ex) => (
          <option key={ex} value={ex} />
        ))}
      </datalist>

      <div className="flex justify-between items-center gap-3 mb-5 pb-3 border-b border-border">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 shrink-0 rounded-lg bg-blue-100 text-blue-600 flex items-center justify-center font-bold text-sm">
            📈
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-foreground">Thêm tài sản đầu tư mới</h2>
            <p className="text-xs text-muted-foreground">Theo dõi danh mục đa dạng: cổ phiếu, crypto, vàng, quỹ...</p>
          </div>
        </div>
        <button
          type="button"
          disabled={isBusy}
          onClick={() => setIsOpen(false)}
          aria-label="Đóng biểu mẫu thêm tài sản"
          title="Đóng"
          className="shrink-0 text-muted-foreground hover:text-foreground p-1 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
        >
          ✕
        </button>
      </div>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (isBusy) return;
          setLoading(true);
          try {
            const fd = new FormData(e.currentTarget);
            const res = await createInvestment(fd);
            if ((res as any)?.error) {
              const err = (res as any).error;
              const msg = typeof err === "string" ? err : Object.values(err).flat()[0] || "Không thể thêm khoản đầu tư";
              toast.error(String(msg));
            } else {
              toast.success("Đã thêm tài sản đầu tư mới vào danh mục!");
              setIsOpen(false);
            }
          } catch (err) {
            console.error(err);
            toast.error("Đã xảy ra lỗi khi lưu tài sản đầu tư");
          } finally {
            setLoading(false);
          }
        }}
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-end"
      >
        {/* Asset Type */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Loại tài sản
          </label>
          <select
            name="assetType"
            value={assetType}
            disabled={isBusy}
            onChange={(e) => setAssetType(e.target.value)}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          >
            {ASSET_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        {/* Name */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Tên tài sản <span className="text-rose-500">*</span>
          </label>
          <input
            type="text"
            name="name"
            required
            disabled={isBusy}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            placeholder="VD: FPT, Bitcoin, Vàng nhẫn 9999..."
          />
        </div>

        {/* Ticker */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Mã giao dịch (Ticker)
          </label>
          <input
            type="text"
            name="ticker"
            disabled={isBusy}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 uppercase"
            placeholder="VD: FPT, BTC, SJC..."
          />
        </div>

        {/* Exchange / Platform */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Sàn / Nơi mua
          </label>
          <input
            type="text"
            name="exchange"
            list="popular-exchanges"
            disabled={isBusy}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            placeholder="VD: HOSE, TCBS, Binance, SJC..."
          />
        </div>

        {/* Quantity */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Số lượng <span className="text-rose-500">*</span>
          </label>
          <input
            type="number"
            step="any"
            min="0.00000001"
            name="quantity"
            required
            disabled={isBusy}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            placeholder="VD: 100 hoặc 0.05"
          />
        </div>

        {/* Buy Price */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Giá mua vào (₫ / đv) <span className="text-rose-500">*</span>
          </label>
          <SmartCurrencyInput
            name="buyPrice"
            required
            min={1}
            disabled={isBusy}
            placeholder="VD: 120,000"
            showQuickButtons={false}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus-visible:border-blue-500 focus-visible:ring-blue-500/20"
          />
        </div>

        {/* Target Price */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Giá mục tiêu / Chốt lời (₫)
          </label>
          <SmartCurrencyInput
            name="targetPrice"
            disabled={isBusy}
            placeholder="VD: 150,000"
            showQuickButtons={false}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 focus-visible:border-blue-500 focus-visible:ring-blue-500/20"
          />
        </div>

        {/* Bought At Date */}
        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Ngày mua <span className="text-rose-500">*</span>
          </label>
          <input
            type="date"
            name="boughtAt"
            required
            disabled={isBusy}
            defaultValue={toVNDateInputValue()}
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5" htmlFor="ai-fee">Phí mua (₫)</label>
          <SmartCurrencyInput id="ai-fee" name="feeAmount" disabled={isBusy} placeholder="0" showQuickButtons={false} className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" />
        </div>

        <div className="md:col-span-2">
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5" htmlFor="ai-source">Nguồn giá tự động</label>
          <PriceSourceSelect id="ai-source" className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20" />
        </div>

        {/* Wallet Deduction (Optional) */}
        {wallets.length > 0 && (
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
              💳 Trích tiền mua từ ví (Tùy chọn)
            </label>
            <select
              name="walletId"
              disabled={isBusy}
              className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">-- Không trừ ví (Tài sản đã có sẵn) --</option>
              {wallets.map((w: any) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({formatCurrency(w.currentBalance ?? w.balance ?? 0)})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Note / Strategy */}
        <div className={wallets.length > 0 ? "md:col-span-2" : "md:col-span-2 xl:col-span-4"}>
          <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
            Ghi chú chiến lược (Tùy chọn)
          </label>
          <input
            type="text"
            name="note"
            disabled={isBusy}
            placeholder="VD: DCA tích sản mỗi tháng, target nắm giữ 3 năm..."
            className="w-full bg-background rounded-xl px-3.5 py-2.5 text-foreground font-medium text-sm focus:outline-none border border-slate-200 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="md:col-span-2 xl:col-span-4 flex flex-wrap justify-end gap-3 mt-3 pt-3 border-t border-border">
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
            className="btn-primary py-2.5 px-6 text-sm font-bold flex items-center gap-2 cursor-pointer shadow-sm transition-all"
            style={{
              opacity: isBusy ? 0.6 : 1,
              pointerEvents: isBusy ? "none" : "auto",
            }}
          >
            <Plus size={16} />
            <span>{isBusy ? "Đang lưu..." : "Thêm tài sản"}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
