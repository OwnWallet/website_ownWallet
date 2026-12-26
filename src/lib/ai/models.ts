/**
 * Danh sách model Gemini dùng chung cho Server & Client (không import SDK / DB ở đây).
 * Dùng cùng SDK chính thức `@google/genai`.
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash";

/** Chuỗi model dự phòng khi model chính quá chậm / quá tải / không khả dụng */
export const FALLBACK_GEMINI_MODELS = ["gemini-helium", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

/** Giá trị đặc biệt: đọc file trực tiếp không cần AI */
export const LOCAL_PARSER_MODEL = "local-parser";

export const SUGGESTED_GEMINI_MODELS: { id: string; label: string }[] = [
  { id: "gemini-helium", label: "gemini-helium (Mới — nhanh, hiệu quả token)" },
  { id: "gemini-3.5-flash", label: "gemini-3.5-flash (Khuyên dùng — nhanh, chính xác)" },
  { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Nhanh, chi phí thấp)" },
  { id: "gemini-3.1-flash-lite", label: "gemini-3.1-flash-lite (Siêu nhanh, tiết kiệm)" },
];

/** Ngưỡng cảnh báo model phản hồi chậm khi kiểm tra kết nối */
export const SLOW_MODEL_WARNING_MS = 15_000;
