import { GoogleGenAI, ThinkingLevel, type Content, type FunctionDeclaration, type GenerateContentConfig, type Part } from "@google/genai";
import { getSystemSetting } from "@/lib/system-settings";

import { DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODELS } from "@/lib/ai/models";

export { DEFAULT_GEMINI_MODEL, FALLBACK_GEMINI_MODELS };

/** Thời gian chờ tối đa cho MỘT lần gọi model (route có maxDuration = 60s) */
export const AI_CALL_TIMEOUT_MS = Number(process.env.AI_CALL_TIMEOUT_MS ?? 25_000);

// Client theo API key hiện hành — đổi key trong Cài đặt thì tự tạo client mới
let _client: { apiKey: string; client: GoogleGenAI } | null = null;

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({ apiKey });
}

export async function getGeminiClient(): Promise<GoogleGenAI> {
  const apiKey = (await getSystemSetting("GEMINI_API_KEY")).trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY chưa được cấu hình. Vui lòng vào Cài đặt để thêm API Key.");
  }
  if (_client?.apiKey !== apiKey) _client = { apiKey, client: createGeminiClient(apiKey) };
  return _client.client;
}

export async function getConfiguredModelName(): Promise<string> {
  return (await getSystemSetting("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)).trim() || DEFAULT_GEMINI_MODEL;
}

/**
 * Giảm mức suy nghĩ xuống MINIMAL với các model hỗ trợ để trích xuất/phân loại nhanh hơn.
 * ("MINIMAL" không được gemini-3.8-flash hỗ trợ.)
 */
export function buildGenerationConfig(
  modelName: string,
  opts: { json?: boolean; withThinking?: boolean; timeoutMs?: number } = {}
): GenerateContentConfig {
  const config: GenerateContentConfig = {
    temperature: 0.1,
    maxOutputTokens: 16384,
  };
  if (opts.json) config.responseMimeType = "application/json";
  if (opts.withThinking !== false && /^gemini-(3\.(5-flash|1-flash-lite)|helium)/.test(modelName)) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  if (opts.timeoutMs && opts.timeoutMs > 0) {
    config.abortSignal = AbortSignal.timeout(opts.timeoutMs);
  }
  return config;
}

/** Kiểm tra kết nối 1 model cụ thể với API key chỉ định */
export async function pingGeminiModel(apiKey: string, modelName: string, timeoutMs = 20_000): Promise<string> {
  const ai = createGeminiClient(apiKey);
  const res = await ai.models.generateContent({
    model: modelName,
    contents: "Ping. Trả lời đúng một từ: PONG",
    config: buildGenerationConfig(modelName, { timeoutMs }),
  });
  return res.text ?? "";
}

export type AiErrorKind = "auth" | "timeout" | "overloaded" | "quota" | "not_found" | "bad_config" | "other";

export function classifyAiError(err: unknown): AiErrorKind {
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  const name = err instanceof Error ? err.name : "";
  const status = typeof err === "object" && err !== null && "status" in err ? Number((err as { status?: unknown }).status) : NaN;
  if (
    status === 401 ||
    status === 403 ||
    msg.includes("api_key_invalid") ||
    msg.includes("api key not valid") ||
    msg.includes("[401") ||
    msg.includes("[403") ||
    msg.includes("permission_denied")
  )
    return "auth";
  if (name === "AbortError" || name === "TimeoutError" || msg.includes("aborted") || msg.includes("timeout") || msg.includes("timed out"))
    return "timeout";
  if (status === 429 || msg.includes("429") || msg.includes("resource exhausted") || msg.includes("quota")) return "quota";
  if (
    status === 503 ||
    status === 500 ||
    msg.includes("503") ||
    msg.includes("500") ||
    msg.includes("high demand") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded")
  )
    return "overloaded";
  if (status === 404 || msg.includes("404") || msg.includes("not found")) return "not_found";
  if (status === 400 || msg.includes("thinking") || msg.includes("[400")) return "bad_config";
  return "other";
}

export function describeAiError(kind: AiErrorKind, modelName?: string): string {
  const m = modelName ? `"${modelName}"` : "AI";
  switch (kind) {
    case "auth":
      return "API Key Gemini không hợp lệ hoặc không có quyền. Vui lòng kiểm tra lại trong Cài đặt.";
    case "timeout":
      return `Model ${m} phản hồi quá chậm (quá ${Math.round(AI_CALL_TIMEOUT_MS / 1000)} giây). Hãy chọn ${DEFAULT_GEMINI_MODEL} trong Cài đặt.`;
    case "quota":
      return "Tài khoản Google Gemini đã đạt giới hạn yêu cầu (429). Vui lòng đợi vài phút.";
    case "overloaded":
      return `Máy chủ Google cho model ${m} đang quá tải (503). Vui lòng thử lại sau.`;
    case "not_found":
      return `Model ${m} không tồn tại hoặc API Key chưa có quyền truy cập.`;
    case "bad_config":
      return `Model ${m} không hỗ trợ cấu hình yêu cầu.`;
    default:
      return "Không thể kết nối tới Google Gemini.";
  }
}

export interface AiCallResult {
  text: string;
  modelUsed: string;
  attempts: { model: string; ms: number; error?: AiErrorKind }[];
}

/**
 * Gọi Gemini qua `@google/genai` với timeout cho từng lần gọi và tự động chuyển model dự phòng khi model chính
 * quá chậm / quá tải / hết quota / không tồn tại. Lỗi API Key thì dừng ngay.
 */
export async function generateWithFallback(
  contentParts: Part[],
  opts: { preferredModel?: string; json?: boolean; deadlineMs?: number } = {}
): Promise<AiCallResult> {
  const client = await getGeminiClient();
  const preferred = opts.preferredModel || (await getConfiguredModelName());
  const chain = [...new Set([preferred, ...FALLBACK_GEMINI_MODELS])];
  const deadline = Date.now() + (opts.deadlineMs ?? 50_000);
  const attempts: AiCallResult["attempts"] = [];
  let lastErr: unknown = null;
  let lastKind: AiErrorKind = "other";

  for (const modelName of chain) {
    const remaining = deadline - Date.now();
    if (remaining < 3_000) break;

    for (const withThinking of [true, false]) {
      const t0 = Date.now();
      try {
        const result = await client.models.generateContent({
          model: modelName,
          contents: contentParts,
          config: buildGenerationConfig(modelName, {
            json: opts.json,
            withThinking,
            timeoutMs: Math.min(AI_CALL_TIMEOUT_MS, remaining),
          }),
        });
        const text = result.text ?? "";
        attempts.push({ model: modelName, ms: Date.now() - t0 });
        if (attempts.length > 1) {
          console.info(`[Import] Dùng model dự phòng ${modelName} sau ${attempts.length - 1} lần thất bại`);
        }
        return { text, modelUsed: modelName, attempts };
      } catch (err) {
        lastErr = err;
        lastKind = classifyAiError(err);
        attempts.push({ model: modelName, ms: Date.now() - t0, error: lastKind });
        console.warn(`[Import] Model ${modelName} lỗi (${lastKind}) sau ${Date.now() - t0}ms`);
        if (lastKind === "auth") throw new Error(describeAiError("auth"));
        // Cấu hình thinking không được hỗ trợ → thử lại cùng model không kèm thinkingConfig
        if (lastKind === "bad_config" && withThinking) continue;
        break;
      }
    }
  }

  const err = new Error(describeAiError(lastKind, preferred));
  (err as any).cause = lastErr;
  (err as any).attempts = attempts;
  throw err;
}

const MAX_TOOL_ROUNDS = 6;

/**
 * Hỏi đáp có gọi hàm. Model dự phòng chỉ được thử ở lượt đầu: khi đã có lời gọi hàm thì giữ nguyên model,
 * vì phần "thought signature" trong nội dung trả về chỉ model đó hiểu.
 */
export async function chatWithTools(input: {
  system: string;
  history: { role: "user" | "model"; text: string }[];
  tools: FunctionDeclaration[];
  run: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  deadlineMs?: number;
}): Promise<string> {
  const client = await getGeminiClient();
  const preferred = await getConfiguredModelName();
  let models = [...new Set([preferred, ...FALLBACK_GEMINI_MODELS])];
  const deadline = Date.now() + (input.deadlineMs ?? 50_000);
  const contents: Content[] = input.history.map((m) => ({ role: m.role, parts: [{ text: m.text }] }));

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    let kind: AiErrorKind = "timeout";
    let response = null;
    for (const model of models) {
      const remaining = deadline - Date.now();
      if (remaining < 3_000) break;
      try {
        response = await client.models.generateContent({
          model,
          contents,
          config: {
            ...buildGenerationConfig(model, { withThinking: false, timeoutMs: Math.min(AI_CALL_TIMEOUT_MS, remaining) }),
            systemInstruction: input.system,
            tools: [{ functionDeclarations: input.tools }],
          },
        });
        models = [model];
        break;
      } catch (err) {
        kind = classifyAiError(err);
        console.warn(`[Assistant] Model ${model} lỗi (${kind})`);
        if (kind === "auth") break;
      }
    }
    if (!response) throw new Error(describeAiError(kind, models[0]));

    const calls = response.functionCalls ?? [];
    const content = response.candidates?.[0]?.content;
    if (calls.length === 0 || !content) return response.text?.trim() ?? "";
    contents.push(content);
    const parts = await Promise.all(
      calls.map(async (call) => {
        const name = call.name ?? "";
        const result = await input.run(name, call.args ?? {}).catch((err) => {
          console.error(`[Assistant] ${name}:`, (err as Error)?.message);
          return { error: "Không đọc được dữ liệu này" };
        });
        return { functionResponse: { id: call.id, name, response: { result } } };
      })
    );
    contents.push({ role: "user", parts });
  }
  throw new Error("Câu hỏi cần quá nhiều bước tra cứu. Hãy hỏi hẹp hơn.");
}
