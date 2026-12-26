export const ASSET_TYPES = [
  { value: "STOCK", label: "📈 Cổ phiếu", defaultExchange: "HOSE" },
  { value: "CRYPTO", label: "🪙 Tiền mã hóa (Crypto)", defaultExchange: "Binance" },
  { value: "GOLD", label: "🥇 Vàng / Kim loại quý", defaultExchange: "SJC" },
  { value: "FUND", label: "📊 Chứng chỉ quỹ / ETF", defaultExchange: "Fmarket" },
  { value: "REAL_ESTATE", label: "🏢 Bất động sản", defaultExchange: "Trực tiếp" },
  { value: "BOND", label: "📜 Trái phiếu", defaultExchange: "TCBS" },
  { value: "SAVINGS", label: "🏦 Tiết kiệm / Tiền gửi", defaultExchange: "Ngân hàng" },
  { value: "OTHER", label: "💎 Khác", defaultExchange: "" },
] as const;

export const ASSET_TYPE_VALUES = ASSET_TYPES.map((t) => t.value) as [string, ...string[]];

export function assetTypeLabel(type: string | null | undefined): string {
  return ASSET_TYPES.find((t) => t.value === type)?.label ?? type ?? "💎 Khác";
}

export const PRICE_SOURCES = ["VN_STOCK", "CRYPTO", "GOLD_CHI", "GOLD_LUONG"] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export const PRICE_SOURCE_LABEL: Record<PriceSource, string> = {
  VN_STOCK: "Cổ phiếu Việt Nam (VNDirect)",
  CRYPTO: "Tiền mã hóa (CoinGecko)",
  GOLD_CHI: "Vàng, số lượng tính bằng chỉ (PNJ)",
  GOLD_LUONG: "Vàng, số lượng tính bằng lượng (PNJ)",
};
