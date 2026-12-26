import { z } from "zod";
import { isSafeEvidenceDataUrl } from "@/lib/evidence";

export const TransactionSchema = z.object({
  amount: z.coerce
    .number({ error: "Số tiền không hợp lệ" })
    .positive("Số tiền phải lớn hơn 0"),
  /** Số tiền theo đồng tiền của ví ngoại tệ */
  originalAmount: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().positive().max(1e12).optional()),
  type: z.enum(["INCOME", "EXPENSE"] as const, { error: "Chọn loại giao dịch" }),
  categoryId: z.string().min(1, "Chọn danh mục"),
  tag: z.string().max(50, "Tag tối đa 50 ký tự").optional().nullable(),
  note: z.string().max(200, "Ghi chú tối đa 200 ký tự").optional().nullable(),
  description: z.string().max(200, "Ghi chú tối đa 200 ký tự").optional().nullable(),
  recordedAt: z.coerce.date({ error: "Chọn thời điểm giao dịch" }),
  goalId: z.string().optional().nullable(),
  walletId: z.string().optional().nullable(),
  // Chỉ nhận ảnh raster dạng data URL. Ảnh cũ (/api/uploads/...) được updateTransaction giữ nguyên, không đi qua đây.
  evidenceUrl: z.preprocess(
    (v) => (v === "" ? null : v),
    z
      .string()
      .refine(isSafeEvidenceDataUrl, "Ảnh chứng từ không hợp lệ hoặc quá lớn (chỉ nhận JPG, PNG, WEBP, GIF, HEIC tối đa 3MB)")
      .optional()
      .nullable()
  ),
  /** Nhãn tự đặt: mảng JSON. Không gửi = giữ nguyên */
  labels: z
    .preprocess((v) => {
      if (typeof v !== "string") return v;
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    }, z.array(z.string().max(100)).max(20))
    .optional(),
  debtPerson: z.string().max(100).optional().nullable(),
  // z.coerce.boolean() biến chuỗi "false" thành true → parse tường minh
  syncToDebt: z
    .preprocess((v) => v === true || v === "true" || v === "on" || v === "1", z.boolean())
    .optional(),
  // Gộp nợ là tùy chọn: mặc định tạo khoản nợ mới
  debtMode: z.preprocess(
    (v) => (v === "MERGE" ? "MERGE" : "NEW"),
    z.enum(["NEW", "MERGE"] as const)
  ).optional(),
  targetDebtId: z.preprocess(
    (v) => (v === "" || v === null || v === undefined || v === "NONE" ? undefined : String(v)),
    z.string().optional()
  ),
});

export type TransactionInput = z.infer<typeof TransactionSchema>;
