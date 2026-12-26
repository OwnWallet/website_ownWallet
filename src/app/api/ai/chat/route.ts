import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ASSISTANT_TOOLS, assistantPrompt, runAssistantTool } from "@/lib/ai/assistant";
import { chatWithTools } from "@/lib/ai/gemini";
import { auth } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  messages: z
    .array(z.object({ role: z.enum(["user", "model"]), text: z.string().trim().min(1).max(4000) }))
    .min(1)
    .max(20)
    .refine((m) => m[0].role === "user" && m[m.length - 1].role === "user"),
});

export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  if (!rateLimit(`assistant:${userId}`, 30, 10 * 60_000).ok) {
    return NextResponse.json({ error: "Bạn hỏi quá nhanh. Thử lại sau ít phút." }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Câu hỏi không hợp lệ" }, { status: 400 });
  try {
    const text = await chatWithTools({
      system: assistantPrompt(),
      history: parsed.data.messages,
      tools: ASSISTANT_TOOLS,
      run: (name, args) => runAssistantTool(userId, name, args),
    });
    if (!text) return NextResponse.json({ error: "Trợ lý không trả lời được câu này. Thử hỏi cách khác." }, { status: 502 });
    return NextResponse.json({ text });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Trợ lý đang bận" }, { status: 502 });
  }
}
