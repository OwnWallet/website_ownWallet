import { z } from "zod";
import {
  MAX_USD_RATE,
  MIN_USD_RATE,
  SUBSCRIPTION_CURRENCIES,
  SUBSCRIPTION_CYCLES,
  SUBSCRIPTION_GROUPS,
  SUBSCRIPTION_STATUSES,
} from "@/lib/subscriptions";

const emptyToNull = (val: unknown) => (val === "" || val === null || val === undefined ? null : val);
const boolish = (val: unknown) => val === true || val === "true" || val === "1" || val === 1 || val === "on";

const optionalId = z.preprocess(emptyToNull, z.string().max(64).nullable().optional());

export const SubscriptionSchema = z.object({
  name: z.string().trim().min(1, "Nhập tên gói / dịch vụ").max(120, "Tên tối đa 120 ký tự"),
  provider: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
  serviceGroup: z.enum(SUBSCRIPTION_GROUPS).default("OTHER"),
  amount: z.coerce.number().positive("Giá phải lớn hơn 0").max(10_000_000_000, "Giá quá lớn"),
  currency: z.enum(SUBSCRIPTION_CURRENCIES).default("VND"),
  exchangeRate: z.preprocess(
    emptyToNull,
    z.coerce
      .number()
      .min(MIN_USD_RATE, `Tỷ giá từ ${MIN_USD_RATE.toLocaleString("vi-VN")}`)
      .max(MAX_USD_RATE, `Tỷ giá tối đa ${MAX_USD_RATE.toLocaleString("vi-VN")}`)
      .nullable()
      .optional()
  ),
  billingCycle: z.enum(SUBSCRIPTION_CYCLES).default("MONTHLY"),
  billingDay: z.preprocess(emptyToNull, z.coerce.number().int().min(1).max(31).nullable().optional()),
  nextBillingDate: z.coerce.date({ message: "Chọn ngày đến hạn tiếp theo" }),
  remindDaysBefore: z.coerce.number().int().min(0, "Tối thiểu 0 ngày").max(30, "Tối đa 30 ngày").default(3),
  autoRenew: z.preprocess(boolish, z.boolean()).default(true),
  status: z.enum(SUBSCRIPTION_STATUSES).default("ACTIVE"),
  cancelUrl: z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .max(500)
      .regex(/^https?:\/\/[^\s]+$/i, "Link phải bắt đầu bằng http:// hoặc https://")
      .nullable()
      .optional()
  ),
  note: z.preprocess(emptyToNull, z.string().max(1000, "Ghi chú tối đa 1.000 ký tự").nullable().optional()),
  walletId: optionalId,
  categoryId: optionalId,
  autoPost: z.preprocess(boolish, z.boolean()).default(false),
  /** JSON: người dùng chung và số tiền mỗi kỳ của họ */
  members: z.preprocess(
    (v) => {
      try {
        return typeof v === "string" && v ? JSON.parse(v) : [];
      } catch {
        return null;
      }
    },
    z
      .array(z.object({ person: z.string().trim().min(1, "Nhập tên người dùng chung").max(100), shareAmount: z.coerce.number().positive("Phần chia phải lớn hơn 0").max(1e10) }))
      .max(20)
  ),
});

export type SubscriptionInput = z.infer<typeof SubscriptionSchema>;

export const MarkSubscriptionPaidSchema = z.object({
  subscriptionId: z.string().min(1).max(64),
  actualAmountVnd: z.coerce.number().positive("Số tiền phải lớn hơn 0").max(10_000_000_000),
  walletId: z.string().min(1, "Chọn ví / thẻ thanh toán").max(64),
  categoryId: optionalId,
  paidDate: z.coerce.date().default(() => new Date()),
  note: z.preprocess(emptyToNull, z.string().max(300).nullable().optional()),
  convertTrialToActive: z.preprocess(boolish, z.boolean()).default(false),
});

export type MarkSubscriptionPaidInput = z.infer<typeof MarkSubscriptionPaidSchema>;

export const UpdateExchangeRateSchema = z.object({
  rate: z.coerce
    .number()
    .min(MIN_USD_RATE, `Tỷ giá từ ${MIN_USD_RATE.toLocaleString("vi-VN")}`)
    .max(MAX_USD_RATE, `Tỷ giá tối đa ${MAX_USD_RATE.toLocaleString("vi-VN")}`),
});

export const SubscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUSES);
