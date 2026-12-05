import { z } from "zod";

// ─────────────────────────────────────────────────────────────────────────────
// Schema cho 1 giao dịch AI phân tích ra
// ─────────────────────────────────────────────────────────────────────────────

export const DuplicateInfoSchema = z.object({
  isDuplicate: z.boolean(),
  type: z.enum(["EXACT", "POTENTIAL"]),
  reason: z.string(),
  matchedTx: z.object({
    id: z.string(),
    amount: z.number(),
    recordedAt: z.string(),
    note: z.string().nullable().optional(),
    categoryName: z.string().optional(),
  }),
});

export type DuplicateInfo = z.infer<typeof DuplicateInfoSchema>;

export const ParsedTransactionSchema = z.object({
  amount: z.number().positive("Số tiền phải > 0"),
  type: z.enum(["INCOME", "EXPENSE"]),
  categoryName: z.string().min(1, "Category không được trống"),
  note: z.string().optional().default(""),
  recordedAt: z
    .string()
    .refine(
      (val) => !isNaN(Date.parse(val)),
      "recordedAt không phải định dạng datetime hợp lệ"
    ),
  confidence: z.number().min(0).max(1).default(1),
  duplicateInfo: DuplicateInfoSchema.optional(),
  // Nguồn gợi ý danh mục: "rule" = quy tắc người dùng đã dạy, "ai" / "local" = bộ phân tích
  categorySource: z.enum(["rule", "ai", "local", "history"]).optional(),
  ruleKeyword: z.string().optional(),
  // Danh mục được gợi ý ban đầu — dùng để biết người dùng có sửa hay không (học quy tắc)
  suggestedCategoryName: z.string().optional(),
});

export type ParsedTransaction = z.infer<typeof ParsedTransactionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema cho request confirm import (sau khi user đã review)
// ─────────────────────────────────────────────────────────────────────────────

// Giới hạn kích thước payload xác nhận import (chặn lạm dụng / rác dữ liệu)
export const MAX_CONFIRM_IMPORT_ROWS = 2000;

export const ConfirmImportSchema = z.object({
  walletId: z.string().max(64).optional().nullable(),
  transactions: z
    .array(
      z.object({
        amount: z.number().positive().finite(),
        type: z.enum(["INCOME", "EXPENSE"]),
        categoryName: z.string().trim().min(1).max(100),
        note: z.string().max(2000).optional().default(""),
        recordedAt: z
          .string()
          .max(64)
          .refine((val) => !isNaN(Date.parse(val)), "recordedAt không phải định dạng datetime hợp lệ"),
        suggestedCategoryName: z.string().max(100).optional(),
        ruleKeyword: z.string().max(200).optional(),
        // Chuyển khoản nội bộ (VD thanh toán thẻ tín dụng): giảm/tăng số dư nhưng không tính là thu/chi
        isTransfer: z.boolean().optional().default(false),
        // Tài khoản phía bên kia của chuyển khoản (VD thẻ tín dụng được trả nợ) — tạo thêm vế ngược chiều
        counterpartWalletId: z.string().max(64).optional().nullable(),
      })
    )
    .min(1, "Phải có ít nhất 1 giao dịch")
    .max(MAX_CONFIRM_IMPORT_ROWS, `Tối đa ${MAX_CONFIRM_IMPORT_ROWS} giao dịch mỗi lần nhập`),
});

export type ConfirmImportPayload = z.infer<typeof ConfirmImportSchema>;
