"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import bcrypt from "bcryptjs";
import fs from "fs/promises";
import path from "path";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { resetGeminiClient, buildGenerationConfig, classifyAiError, describeAiError } from "@/lib/ai/gemini";
import { DEFAULT_GEMINI_MODEL, SLOW_MODEL_WARNING_MS } from "@/lib/ai/models";
import { getSystemSetting, setSystemSetting } from "@/lib/system-settings";
import { getAdminUserId } from "@/lib/admin";
import { rateLimit, formatRetryAfter } from "@/lib/rate-limit";

const ADMIN_ONLY_ERROR = "Chỉ quản trị viên mới được thay đổi cấu hình AI dùng chung cho hệ thống.";
import {
  ChangePasswordSchema,
  UpdateProfileSchema,
  CreateCategorySchema,
} from "@/schemas/settings";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export async function changePassword(formData: FormData) {
  const userId = await getUserId();
  const raw = Object.fromEntries(formData);
  const parsed = ChangePasswordSchema.safeParse(raw);

  if (!parsed.success) {
    return { error: parsed.error.flatten().fieldErrors };
  }

  const user = await db.orm.public.User.where({ id: userId }).first();
  if (!user) return { error: "Không tìm thấy người dùng" };

  const isOldMatch = await bcrypt.compare(parsed.data.oldPassword, user.password);
  if (!isOldMatch) {
    return { error: { oldPassword: ["Mật khẩu hiện tại không chính xác"] } };
  }

  const newHash = await bcrypt.hash(parsed.data.newPassword, 12);
  await db.orm.public.User.where({ id: userId }).update({
    password: newHash,
  });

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
    const relatedSources = await t.orm.public.CashFlowSource
      .where({ userId, categoryId: id })
      .all();
    for (const s of relatedSources) {
      await t.orm.public.CashFlowSource.where({ id: s.id }).update({ categoryId: null });
    }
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
  const apiKey = (await getSystemSetting("GEMINI_API_KEY", process.env.GEMINI_API_KEY || "")).trim();
  const model = (await getSystemSetting("GEMINI_MODEL", process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL)).trim();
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

  if (!rawApiKey) {
    return { error: "API Key không được để trống" };
  }

  // Chống Environment Variable Injection / Parameter Pollution
  const SAFE_API_KEY_REGEX = /^[A-Za-z0-9_\-\.]{10,256}$/;
  if (!SAFE_API_KEY_REGEX.test(rawApiKey)) {
    return { error: "API Key chứa ký tự không hợp lệ hoặc độ dài không đúng định dạng." };
  }

  const SAFE_MODEL_REGEX = /^[a-zA-Z0-9\.\-_]{3,50}$/;
  if (!SAFE_MODEL_REGEX.test(rawModel)) {
    return { error: "Tên model không hợp lệ." };
  }

  const apiKey = rawApiKey;
  const model = rawModel;

  try {
    // 1. Lưu bền vững vào cơ sở dữ liệu PostgreSQL (hoạt động tốt trên Vercel, Serverless, Docker)
    await setSystemSetting("GEMINI_API_KEY", apiKey);
    await setSystemSetting("GEMINI_MODEL", model);

    // 2. Cập nhật in-memory runtime
    process.env.GEMINI_API_KEY = apiKey;
    process.env.GEMINI_MODEL = model;
    resetGeminiClient(apiKey);

    // 3. Thử đồng bộ vào file .env.local nếu môi trường hỗ trợ ghi file (local development)
    try {
      const envPath = path.join(process.cwd(), ".env.local");
      let content = "";
      try {
        content = await fs.readFile(envPath, "utf-8");
      } catch {
        content = "";
      }

      const keyRegex = /^GEMINI_API_KEY=.*$/m;
      if (keyRegex.test(content)) {
        content = content.replace(keyRegex, `GEMINI_API_KEY="${apiKey}"`);
      } else {
        content += `\nGEMINI_API_KEY="${apiKey}"\n`;
      }

      const modelRegex = /^GEMINI_MODEL=.*$/m;
      if (modelRegex.test(content)) {
        content = content.replace(modelRegex, `GEMINI_MODEL="${model}"`);
      } else {
        content += `\nGEMINI_MODEL="${model}"\n`;
      }

      await fs.writeFile(envPath, content, "utf-8");
    } catch (fsErr: any) {
      // Trên môi trường Serverless (Vercel, AWS Lambda, Render...), hệ thống tệp là read-only (EROFS).
      // Điều này là bình thường và cấu hình đã được lưu an toàn trong PostgreSQL.
      console.info("[Settings] Ghi file .env.local bỏ qua do filesystem là read-only (Serverless/Vercel):", fsErr?.message);
    }

    revalidatePath("/settings");
    revalidatePath("/import");

    return { success: true };
  } catch (err: any) {
    console.error("Failed to update AI API key:", err);
    return { error: "Lỗi lưu cấu hình: " + (err?.message || "Không thể lưu vào cơ sở dữ liệu") };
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
    (await getSystemSetting("GEMINI_API_KEY", process.env.GEMINI_API_KEY || "")).trim();
  if (!key) {
    return { success: false, error: "Chưa nhập API Key để kiểm tra." };
  }

  const modelName =
    modelToTest?.trim() ||
    (await getSystemSetting("GEMINI_MODEL", process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL)).trim();
  if (!/^[a-zA-Z0-9.\-_]{3,60}$/.test(modelName)) {
    return { success: false, error: "Tên model không hợp lệ." };
  }

  // Kiểm tra sức khỏe thực tế: gọi model với timeout, đo độ trễ và cảnh báo nếu quá chậm cho Import
  const t0 = Date.now();
  try {
    const ai = new GoogleGenerativeAI(key);
    const model = ai.getGenerativeModel(
      { model: modelName, generationConfig: buildGenerationConfig(modelName) },
      { timeout: 30_000 }
    );
    const result = await model.generateContent("Ping. Trả lời đúng một từ: PONG");
    result.response.text();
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
