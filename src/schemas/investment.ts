import { z } from "zod";
import { ASSET_TYPE_VALUES, PRICE_SOURCES } from "@/lib/asset-types";

const blank = (val: unknown) => (val === "" || val === null || val === undefined ? undefined : val);
const cost = (message: string) => z.preprocess(blank, z.coerce.number().min(0, message).default(0));
const priceSource = z.preprocess((v) => blank(v) ?? null, z.enum(PRICE_SOURCES).nullable());
/** Ngày từ ô nhập ngày: 00:00 giờ Việt Nam */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Chọn ngày").transform((d) => new Date(`${d}T00:00:00+07:00`));

export const InvestmentSchema = z.object({
  name: z.string().min(1, "Nhập tên tài sản").max(100),
  ticker: z.string().max(20).optional(),
  assetType: z.string().optional(),
  exchange: z.string().optional(),
  note: z.string().optional(),
  targetPrice: z
    .preprocess((val) => (val === "" || val === null || val === undefined ? undefined : val), z.coerce.number().positive().optional()),
  quantity: z.coerce.number().positive("Số lượng phải lớn hơn 0"),
  buyPrice: z.coerce.number().positive("Giá mua phải lớn hơn 0"),
  boughtAt: z.coerce.date({ error: "Chọn ngày mua" }),
  walletId: z.string().optional().nullable(),
  feeAmount: cost("Phí không hợp lệ"),
  priceSource,
});

export const UpdatePriceSchema = z.object({
  currentPrice: z.coerce.number().positive("Giá phải lớn hơn 0"),
});

export const InvestLogSchema = z.object({
  action: z.enum(["BUY", "SELL"] as const),
  quantity: z.coerce.number().positive("Số lượng phải lớn hơn 0"),
  price: z.coerce.number().positive("Giá phải lớn hơn 0"),
  walletId: z.string().optional().nullable(),
  recordedAt: z.coerce.date().default(() => new Date()),
  feeAmount: cost("Phí không hợp lệ"),
  taxAmount: cost("Thuế không hợp lệ"),
});

export const EditInvestmentSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên tài sản").max(100),
  ticker: z.string().trim().max(20).default(""),
  assetType: z.enum(ASSET_TYPE_VALUES),
  exchange: z.string().trim().max(100).default(""),
  note: z.string().trim().max(500).default(""),
  targetPrice: z.preprocess(blank, z.coerce.number().positive("Giá mục tiêu phải lớn hơn 0").optional()),
  priceSource,
  // Chỉ gửi khi khoản đầu tư mới có đúng một lệnh mua
  quantity: z.preprocess(blank, z.coerce.number().positive("Số lượng phải lớn hơn 0").optional()),
  buyPrice: z.preprocess(blank, z.coerce.number().positive("Giá mua phải lớn hơn 0").optional()),
  boughtAt: day.optional(),
});

export const InvestIncomeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("CASH"),
    amount: z.coerce.number().positive("Số tiền phải lớn hơn 0"),
    walletId: z.string().optional().nullable(),
    recordedAt: day,
  }),
  z.object({ kind: z.literal("STOCK"), quantity: z.coerce.number().positive("Số lượng phải lớn hơn 0"), recordedAt: day }),
]);

export const AllocationSchema = z
  .array(z.object({ assetType: z.enum(ASSET_TYPE_VALUES), percent: z.coerce.number().min(0).max(100) }))
  .max(ASSET_TYPE_VALUES.length)
  .refine((rows) => rows.length === 0 || Math.abs(rows.reduce((s, r) => s + r.percent, 0) - 100) < 0.01, "Tổng tỷ lệ phải bằng 100%");

export type InvestmentInput = z.infer<typeof InvestmentSchema>;
export type UpdatePriceInput = z.infer<typeof UpdatePriceSchema>;
export type InvestLogInput = z.infer<typeof InvestLogSchema>;
