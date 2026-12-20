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
  // Tag chi tiết gợi ý tự động từ nội dung / danh mục (VD "Grab", "Cà phê")
  // Chấp nhận mọi giá trị (AI có thể trả null / chuỗi dài) — chuẩn hóa về chuỗi ≤ 60 ký tự để không loại bỏ cả dòng
  tag: z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, 60) : ""), z.string()),
  // Thông tin bổ sung từ sao kê (Techcombank: Đối tác / NH Đối tác / Số bút toán) — chỉ để hiển thị & gợi ý
  counterparty: z.string().max(200).optional().catch(undefined),
  counterpartyBank: z.string().max(120).optional().catch(undefined),
  referenceNo: z.string().max(80).optional().catch(undefined),
  /** Đối tác trùng tên chủ tài khoản và ở ngân hàng khác → có thể là chuyển khoản cho chính mình */
  isSelfTransfer: z.boolean().optional().catch(undefined),
});

export type ParsedTransaction = z.infer<typeof ParsedTransactionSchema>;

// ─────────────────────────────────────────────────────────────────────────────
// Schema cho request confirm import (sau khi user đã review)
// ─────────────────────────────────────────────────────────────────────────────

// Giới hạn kích thước payload xác nhận import (chặn lạm dụng / rác dữ liệu)
export const MAX_CONFIRM_IMPORT_ROWS = 2000;

/** Kích thước tối đa (ký tự) của 1 ảnh hóa đơn dạng data URL đính kèm khi import (~1,1 MB ảnh) */
export const MAX_IMPORT_EVIDENCE_LENGTH = 1_500_000;

/**
 * Chỉ nhận ảnh raster dạng data URL base64 (ảnh được nén ngay trên trình duyệt).
 * Chặn SVG (có thể chứa script) và mọi URL/đường dẫn khác — kể cả /api/uploads/...,
 * vì route đó cấp quyền xem tệp cho bất kỳ ai có giao dịch trỏ tới tên tệp.
 */
const IMPORT_EVIDENCE_DATA_URL = /^data:image\/(?:jpeg|jpg|png|webp|gif|heic|heif);base64,[A-Za-z0-9+/]+={0,2}$/;

export const ImportEvidenceUrlSchema = z
  .string()
  .max(MAX_IMPORT_EVIDENCE_LENGTH, "Ảnh hóa đơn quá lớn")
  .regex(IMPORT_EVIDENCE_DATA_URL, "Ảnh hóa đơn không hợp lệ")
  .nullable()
  .optional();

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
        // Tag chi tiết — lưu chuẩn hóa thành "[Tag: ...]" trong ghi chú
        tag: z.string().trim().max(60).optional().default(""),
        // 1 ảnh hóa đơn / biên lai đính kèm cho dòng giao dịch
        evidenceUrl: ImportEvidenceUrlSchema,
      })
    )
    .min(1, "Phải có ít nhất 1 giao dịch")
    .max(MAX_CONFIRM_IMPORT_ROWS, `Tối đa ${MAX_CONFIRM_IMPORT_ROWS} giao dịch mỗi lần nhập`),
});

export type ConfirmImportPayload = z.infer<typeof ConfirmImportSchema>;
