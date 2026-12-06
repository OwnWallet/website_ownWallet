import type { CSSProperties } from "react";

/**
 * Style dùng chung cho form Thêm / Sửa giao dịch (trước đây chép lại ở cả 2 file).
 * Không đặt `outline: none` — để giữ viền focus mặc định khi dùng bàn phím.
 */
export const txInputStyle: CSSProperties = {
  width: "100%",
  padding: "10px 14px",
  borderRadius: "8px",
  backgroundColor: "#ffffff",
  border: "1px solid #cbd5e1",
  color: "#090d16",
  fontSize: "14px",
  boxSizing: "border-box",
};

export const txLabelStyle: CSSProperties = {
  display: "block",
  fontSize: "13px",
  fontWeight: 600,
  color: "#334155",
  marginBottom: "6px",
};
