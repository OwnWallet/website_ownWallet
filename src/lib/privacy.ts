/** Chế độ riêng tư: làm mờ mọi con số tiền trên màn hình (Shift+P). Chỉ là che mắt, dữ liệu vẫn nằm trong trang. */
export const PRIVACY_COOKIE = "ownwallet_privacy";

const MONEY_TEXT = /\d[\d.,]*\s*(₫|đ(?![\p{L}])|tr(?![\p{L}])|k(?![\p{L}])|USD|VND)|\$\s*\d/iu;

export function isMoneyText(text: string | null | undefined): boolean {
  return Boolean(text) && MONEY_TEXT.test(text as string);
}
