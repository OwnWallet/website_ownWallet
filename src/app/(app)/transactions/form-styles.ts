import type { CSSProperties } from "react";

/**
 * Style dùng chung cho form Thêm / Sửa giao dịch (trước đây chép lại ở cả 2 file).
 * Không đặt `outline: none` — để giữ viền focus mặc định khi dùng bàn phím.
 * Màu lấy từ CSS variables của design system (globals.css) thay vì mã hex cứng.
 */
export const txInputStyle: CSSProperties = {
  width: "100%",
  padding: "10px 14px",
  borderRadius: "8px",
  backgroundColor: "var(--bg-input)",
  border: "1px solid var(--border-input)",
  color: "var(--foreground)",
  fontSize: "14px",
  boxSizing: "border-box",
};

/**
 * Style cho ô số tiền (SmartCurrencyInput có ký hiệu ₫): KHÔNG đặt padding-right inline,
 * để class `pr-9` của SmartCurrencyInput giữ chỗ cho ký hiệu tiền tệ (inline style luôn thắng class).
 */
export const txAmountInputStyle: CSSProperties = {
  width: "100%",
  paddingTop: "10px",
  paddingBottom: "10px",
  paddingLeft: "14px",
  borderRadius: "8px",
  backgroundColor: "var(--bg-input)",
  border: "1px solid var(--border-input)",
  color: "var(--foreground)",
  fontSize: "14px",
  boxSizing: "border-box",
};

export const txLabelStyle: CSSProperties = {
  display: "block",
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--fg-muted)",
  marginBottom: "6px",
};
