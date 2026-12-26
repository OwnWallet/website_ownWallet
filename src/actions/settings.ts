"use server";

import { revalidatePath } from "next/cache";
import { auth, signIn } from "@/lib/auth";
import { clearSessionVersion } from "@/lib/session-version";
import { db } from "@/lib/db";
import bcrypt from "bcryptjs";
import { classifyAiError, describeAiError, pingGeminiModel } from "@/lib/ai/gemini";
import { DEFAULT_GEMINI_MODEL, SLOW_MODEL_WARNING_MS } from "@/lib/ai/models";
import { getSystemSetting, setSystemSetting } from "@/lib/system-settings";
import { getAdminUserId } from "@/lib/admin";
import { rateLimit, formatRetryAfter } from "@/lib/rate-limit";
import { mergeBudgetRows } from "@/lib/category-merge";
import { moveCategoryRules } from "@/lib/category-rules-db";
import { isDebtCategory } from "@/lib/debt-sync";
import { TRANSFER_CATEGORY_NAME } from "@/lib/finance";
import { ActionError, lockOwnedRow, safeErrorMessage } from "@/lib/optimistic-update";
import {
  ChangePasswordSchema,
  SetPasswordSchema,
  UpdateProfileSchema,
  CreateCategorySchema,
} from "@/schemas/settings";

const ADMIN_ONLY_ERROR = "Chỉ quản trị viên mới được thay đổi cấu hình AI dùng chung cho hệ thống.";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export async function changePassword(formData: FormData) {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  const userId = session.user.id;

  const limit = rateLimit(`change-password:${userId}`, 10, 15 * 60 * 1000);
  if (!limit.ok) {
    return { error: `Bạn đã thử quá nhiều lần. Vui lòng thử lại sau ${formatRetryAfter(limit.retryAfterMs)}.` };
  }

  // Vừa đăng nhập Google = vừa chứng minh sở hữu email → được đặt mật khẩu mà không cần mật khẩu cũ
  const canSkipOld = Boolean((session as { recentGoogleAuth?: boolean }).recentGoogleAuth);
  const raw = Object.fromEntries(formData);
  const parsed = canSkipOld ? SetPasswordSchema.safeParse(raw) : ChangePasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const user = await db.orm.public.User.where({ id: userId }).first();
  if (!user) return { error: "Không tìm thấy người dùng" };

  if (!canSkipOld && !(await bcrypt.compare(parsed.data.oldPassword, user.password))) {
    return { error: { oldPassword: ["Mật khẩu hiện tại không chính xác"] } };
  }

  const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
  // So sánh hash cũ ngay lúc ghi: 2 lần đổi song song không ghi đè nhau
  const changed = await db.orm.public.User
    .where({ id: userId, password: user.password })
    .updateAndCount({ password: newHash });
  if (changed === 0) return { error: "Mật khẩu vừa được thay đổi ở nơi khác. Vui lòng tải lại trang." };
  clearSessionVersion(userId);

  // Mọi phiên cũ (kể cả phiên này) đã bị thu hồi → cấp lại phiên cho thiết bị đang dùng
  try {
    await signIn("credentials", { email: user.email, password: parsed.data.newPassword, redirect: false });
  } catch (err) {
    console.warn("[settings] Không cấp lại được phiên sau khi đổi mật khẩu:", (err as Error)?.message);
    return { success: true, needsLogin: true };
  }
  return { success: true };
}

export async function updateProfile(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = UpdateProfileSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  await db.orm.public.User.where({ id: userId }).update({
    name: parsed.data.name,
    timezone: parsed.data.timezone,
  });

  revalidatePath("/settings");
  revalidatePath("/dashboard");
  return { success: true };
}

export async function createCategory(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = CreateCategorySchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  // Check duplicate name for user
  const existing = await db.orm.public.Category
    .where({ userId, name: parsed.data.name })
    .first();

  if (existing) {
    return { error: { name: ["Tên danh mục này đã tồn tại"] } };
  }

  await db.orm.public.Category.create({
    name: parsed.data.name,
    type: parsed.data.type,
    color: parsed.data.color,
    icon: parsed.data.icon || "📁",
    isDefault: false,
    userId,
  });

  revalidatePath("/settings");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions");
  return { success: true };
}

export async function updateCategory(id: string, formData: FormData): Promise<{ error?: string; success?: boolean }> {
  const userId = await getUserId();
  const parsed = CreateCategorySchema.omit({ type: true }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { color } = parsed.data;
  const name = parsed.data.name.trim();
  if (!name) return { error: "Nhập tên danh mục" };

  const category = await db.orm.public.Category.where({ id, userId }).first();
  if (!category) return { error: "Không tìm thấy danh mục" };
  if (name !== category.name) {
    if (category.name === TRANSFER_CATEGORY_NAME) return { error: "Danh mục chuyển khoản do hệ thống quản lý, không đổi tên được" };
    if (isDebtCategory({ ...category, name } as any) !== isDebtCategory(category as any)) {
      return { error: "Tên này làm thay đổi cách tính nợ của danh mục. Hãy chọn tên khác." };
    }
    if (await db.orm.public.Category.select("id").where({ userId, name }).first()) return { error: "Tên danh mục này đã tồn tại" };
  }

  const isHidden = formData.get("isHidden") === "on";
  if (isHidden && category.name === TRANSFER_CATEGORY_NAME) return { error: "Không ẩn được danh mục chuyển khoản" };
  await db.orm.public.Category.where({ id, userId }).update({ name, color, icon: parsed.data.icon || "📁", isHidden });
  revalidatePath("/", "layout");
  return { success: true };
}

/** Chuyển mọi dữ liệu của danh mục nguồn sang danh mục đích rồi xóa danh mục nguồn */
export async function mergeCategory(sourceId: string, targetId: string): Promise<{ error: string } | { count: number }> {
  const userId = await getUserId();
  if (sourceId === targetId) return { error: "Chọn hai danh mục khác nhau" };

  let count = 0;
  try {
    await db.transaction(async (t: any) => {
      // Khóa theo thứ tự id để hai lần gộp ngược chiều không chờ nhau
      const rows = new Map<string, any>();
      for (const id of [sourceId, targetId].sort()) rows.set(id, await lockOwnedRow<any>(t.orm.public.Category, id, userId));
      const source = rows.get(sourceId);
      const target = rows.get(targetId);
      if (!source || !target) throw new ActionError("Không tìm thấy danh mục");
      if (source.type !== target.type) throw new ActionError("Chỉ gộp được hai danh mục cùng loại");
      if ([source, target].some((c) => isDebtCategory(c) || c.name === TRANSFER_CATEGORY_NAME)) {
        throw new ActionError("Không gộp được danh mục nợ hoặc chuyển khoản");
      }

      const budgets = (id: string) => t.orm.public.Budget.where({ userId, categoryId: id }).all() as Promise<any[]>;
      const toRow = (b: any) => ({ month: b.month, year: b.year, limitAmount: Number(b.limitAmount) });
      const [sourceBudgets, targetBudgets] = [await budgets(sourceId), await budgets(targetId)];
      if (sourceBudgets.length > 0) {
        for (const row of mergeBudgetRows(targetBudgets.map(toRow), sourceBudgets.map(toRow))) {
          await t.orm.public.Budget.upsert({
            create: { userId, categoryId: targetId, month: row.month, year: row.year, limitAmount: String(row.limitAmount) },
            update: { limitAmount: String(row.limitAmount) },
            conflictOn: { userId, categoryId: targetId, month: row.month, year: row.year },
          });
        }
        await t.orm.public.Budget.where({ userId, categoryId: sourceId }).deleteAndCount();
      }

      count = await t.orm.public.Transaction.where({ userId, categoryId: sourceId }).updateAndCount({ categoryId: targetId });
      await t.orm.public.CashFlowSource.where({ userId, categoryId: sourceId }).updateAndCount({ categoryId: targetId });
      await t.orm.public.Subscription.where({ userId, categoryId: sourceId }).updateAndCount({ categoryId: targetId });
      // Mẫu bấm một chạm bị xóa theo danh mục nên phải chuyển trước
      await t.orm.public.TransactionTemplate.where({ userId, categoryId: sourceId }).updateAndCount({ categoryId: targetId });
      await t.orm.public.InboxItem.where({ userId, categoryId: sourceId }).updateAndCount({ categoryId: targetId });
      await t.orm.public.Category.where({ id: sourceId, userId }).delete();
    });
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể gộp danh mục") };
  }
  await moveCategoryRules(userId, sourceId, targetId).catch((err) => console.error("[category] Không chuyển được quy tắc:", err?.message));
  revalidatePath("/", "layout");
  return { count };
}

export async function deleteCategory(id: string) {
  const userId = await getUserId();

  const category = await db.orm.public.Category.where({ id, userId }).first();
  if (!category) return { error: "Không tìm thấy danh mục" };

  // Dùng LIMIT 1 thay vì .all() để tránh full scan bảng Transaction
  const [txInUse, budgetInUse] = await Promise.all([
    db.orm.public.Transaction
      .select("id")
      .where({ categoryId: id, userId })
      .first(),
    db.orm.public.Budget
      .select("id")
      .where({ categoryId: id, userId })
      .first(),
  ]);

  if (txInUse) {
    return {
      error: "Không thể xóa danh mục đang được sử dụng trong các giao dịch.",
    };
  }

  if (budgetInUse) {
    return {
      error: "Không thể xóa danh mục đang được thiết lập Ngân sách chi tiêu. Vui lòng xóa ngân sách liên quan trước.",
    };
  }

  await db.transaction(async (t: any) => {
    await t.orm.public.CashFlowSource.where({ userId, categoryId: id }).updateAndCount({ categoryId: null });
    await t.orm.public.Category.where({ id, userId }).delete();
  });

  revalidatePath("/settings");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions");
  revalidatePath("/income");
  return { success: true };
}


export async function getAiConfig() {
  const adminId = await getAdminUserId();
  const canManage = adminId !== null;
  const apiKey = (await getSystemSetting("GEMINI_API_KEY")).trim();
  const model = (await getSystemSetting("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)).trim();
  const isConfigured = Boolean(apiKey && apiKey.length > 10);

  let maskedKey = "";
  if (apiKey && canManage) {
    if (apiKey.length > 12) {
      maskedKey = `${apiKey.slice(0, 6)}••••••••${apiKey.slice(-4)}`;
    } else {
      maskedKey = "••••••••";
    }
  }

  return {
    isConfigured,
    maskedKey,
    model,
    canManage,
  };
}

export async function updateAiApiKey(formData: FormData) {
  const adminId = await getAdminUserId();
  if (!adminId) return { error: ADMIN_ONLY_ERROR };
  const rawApiKey = (formData.get("apiKey") as string)?.trim() || "";
  const rawModel = ((formData.get("model") as string)?.trim()) || DEFAULT_GEMINI_MODEL;

  // Bỏ trống API Key = giữ key đang dùng, chỉ đổi model
  if (!rawApiKey && !(await getSystemSetting("GEMINI_API_KEY"))) {
    return { error: "API Key không được để trống" };
  }

  const SAFE_API_KEY_REGEX = /^[A-Za-z0-9_\-\.]{10,256}$/;
  if (rawApiKey && !SAFE_API_KEY_REGEX.test(rawApiKey)) {
    return { error: "API Key chứa ký tự không hợp lệ hoặc độ dài không đúng định dạng." };
  }

  const SAFE_MODEL_REGEX = /^[a-zA-Z0-9\.\-_]{3,50}$/;
  if (!SAFE_MODEL_REGEX.test(rawModel)) {
    return { error: "Tên model không hợp lệ." };
  }

  try {
    // Lưu trong PostgreSQL (key được mã hóa). Không ghi .env.local: key dạng văn bản thuần trên đĩa,
    // và trên serverless filesystem chỉ đọc.
    if (rawApiKey) await setSystemSetting("GEMINI_API_KEY", rawApiKey);
    await setSystemSetting("GEMINI_MODEL", rawModel);

    revalidatePath("/settings");
    revalidatePath("/import");

    return { success: true };
  } catch (err) {
    console.error("Failed to update AI API key:", err);
    return { error: "Không thể lưu cấu hình vào cơ sở dữ liệu. Vui lòng thử lại." };
  }
}

export async function testAiApiKey(apiKeyToTest?: string, modelToTest?: string) {
  const adminId = await getAdminUserId();
  if (!adminId) return { success: false, error: ADMIN_ONLY_ERROR };

  const limit = rateLimit(`ai-test:${adminId}`, 10, 10 * 60 * 1000);
  if (!limit.ok) {
    return { success: false, error: `Kiểm tra quá nhiều lần. Thử lại sau ${formatRetryAfter(limit.retryAfterMs)}.` };
  }
  const key =
    apiKeyToTest?.trim() ||
    (await getSystemSetting("GEMINI_API_KEY")).trim();
  if (!key) {
    return { success: false, error: "Chưa nhập API Key để kiểm tra." };
  }

  const modelName =
    modelToTest?.trim() ||
    (await getSystemSetting("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)).trim();
  if (!/^[a-zA-Z0-9.\-_]{3,60}$/.test(modelName)) {
    return { success: false, error: "Tên model không hợp lệ." };
  }

  // Kiểm tra sức khỏe thực tế: gọi model với timeout, đo độ trễ và cảnh báo nếu quá chậm cho Import
  const t0 = Date.now();
  try {
    await pingGeminiModel(key, modelName, 30_000);
    const ms = Date.now() - t0;
    const seconds = (ms / 1000).toFixed(1);
    if (ms > SLOW_MODEL_WARNING_MS) {
      return {
        success: true,
        latencyMs: ms,
        warning: true,
        message: `API Key hợp lệ nhưng model ${modelName} phản hồi rất chậm (${seconds} giây) — Import có thể bị quá thời gian. Nên chọn ${DEFAULT_GEMINI_MODEL}.`,
      };
    }
    return { success: true, latencyMs: ms, message: `Kết nối thành công với ${modelName} (${seconds} giây).` };
  } catch (err: any) {
    console.error("Test Gemini API Key failed:", err?.message);
    const kind = classifyAiError(err);
    return { success: false, latencyMs: Date.now() - t0, error: describeAiError(kind, modelName) };
  }
}
