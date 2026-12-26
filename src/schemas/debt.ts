import { z } from "zod";

const emptyToUndefined = (val: unknown) =>
  val === "" || val === null || val === undefined ? undefined : val;

export const DebtSchema = z.object({
  person: z.string().min(1, "Nhập tên người").max(100),
  amount: z.coerce.number().positive("Số tiền phải lớn hơn 0"),
  direction: z.enum(["OWE", "OWED"] as const, { error: "Chọn chiều nợ" }),
  priority: z.enum(["HIGH", "NORMAL", "LOW"] as const).default("NORMAL"),
  dueDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  note: z.string().max(2000).optional(),
  // Ngày phát sinh khoản nợ (mặc định: thời điểm tạo)
  occurredAt: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
});

export const DebtUpdateSchema = z.object({
  person: z.string().min(1, "Nhập tên người").max(100),
  amount: z.coerce.number().positive("Số tiền phải lớn hơn 0"),
  paidAmount: z.coerce.number().min(0, "Số tiền đã trả không được âm").optional(),
  direction: z.enum(["OWE", "OWED"] as const, { error: "Chọn chiều nợ" }),
  priority: z.enum(["HIGH", "NORMAL", "LOW"] as const).default("NORMAL"),
  dueDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  note: z.string().max(2000).optional(),
}).refine((d) => d.paidAmount === undefined || d.paidAmount <= d.amount, {
  message: "Số tiền đã trả không được lớn hơn số tiền nợ",
  path: ["paidAmount"],
});

export const DebtPaymentSchema = z.object({
  paidAmount: z.coerce.number().positive("Số tiền phải lớn hơn 0"),
  /** Tiền lãi trả kèm: tính vào thu/chi, không trừ vào gốc */
  interest: z.preprocess(emptyToUndefined, z.coerce.number().min(0, "Tiền lãi không được âm").default(0)),
  note: z.string().max(2000).optional(),
  // Ngày thanh toán thực tế (mặc định: bây giờ)
  recordedAt: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
});

export const DebtSplitSchema = z.object({
  splitAmount: z.coerce.number().positive("Số tiền tách phải lớn hơn 0"),
  person: z.string().max(100).optional(),
  dueDate: z.preprocess(emptyToUndefined, z.coerce.date().optional()),
  note: z.string().max(2000).optional(),
});

export type DebtInput = z.infer<typeof DebtSchema>;
export type DebtUpdateInput = z.infer<typeof DebtUpdateSchema>;
export type DebtPaymentInput = z.infer<typeof DebtPaymentSchema>;
export type DebtSplitInput = z.infer<typeof DebtSplitSchema>;

export const SyncItemConfigSchema = z.object({
  txId: z.string().min(1, "Mã giao dịch không hợp lệ"),
  actionType: z.enum(["CREATE", "MERGE", "PAYMENT"] as const),
  person: z.string().max(100).default(""),
  direction: z.enum(["OWE", "OWED"] as const),
  targetDebtId: z.string().optional(),
});

export const SyncTransactionsAdvancedSchema = z
  .array(SyncItemConfigSchema)
  .min(1, "Vui lòng chọn ít nhất một giao dịch để đồng bộ");
