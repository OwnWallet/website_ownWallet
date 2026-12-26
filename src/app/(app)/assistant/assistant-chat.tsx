"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, SendHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

interface Message {
  role: "user" | "model";
  text: string;
}
/** Số tin gần nhất gửi kèm mỗi câu hỏi; lẻ để tin đầu luôn là của người dùng */
const HISTORY = 11;
const EXAMPLES = ["Tháng này tôi chi nhiều nhất vào đâu?", "So với tháng trước tôi tiêu tăng hay giảm?", "Tuần tới có khoản nào phải trả?", "Khi nào tôi có thể hết tiền?"];

export function AssistantChat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (messages.length > 0) endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, busy]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    const next: Message[] = [...messages, { role: "user", text: q }];
    setMessages(next);
    setText("");
    setError("");
    setBusy(true);
    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next.slice(-HISTORY).map((m) => ({ ...m, text: m.text.slice(0, 4000) })) }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.text) throw new Error(data?.error ?? "Trợ lý đang bận. Vui lòng thử lại.");
      setMessages([...next, { role: "model", text: data.text }]);
    } catch (err) {
      // Bỏ câu hỏi chưa được trả lời khỏi lịch sử và trả lại ô nhập để gửi lại
      setMessages(messages);
      setText(q);
      setError(err instanceof Error ? err.message : "Trợ lý đang bận. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <div className="space-y-3" role="log" aria-live="polite">
        {messages.length === 0 && !busy && (
          <div className="flex flex-wrap gap-2">
            {EXAMPLES.map((e) => (
              <button key={e} type="button" onClick={() => ask(e)} className="btn-secondary px-3.5 py-2 text-left text-sm">{e}</button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cn("w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-2xl px-4 py-2.5 text-sm leading-relaxed", m.role === "user" ? "ml-auto bg-primary text-primary-foreground" : "border border-border bg-card")}>
            {m.text}
          </div>
        ))}
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Đang xem dữ liệu của bạn...</p>
        )}
        <div ref={endRef} />
      </div>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            ask(text);
          }}
          rows={2}
          maxLength={1000}
          aria-label="Câu hỏi"
          placeholder="Hỏi về tiền của bạn"
          className="form-input min-w-0 flex-1 resize-none"
        />
        <button type="submit" disabled={busy || !text.trim()} aria-label="Gửi" className="btn-primary grid h-11 w-11 shrink-0 place-items-center p-0 disabled:opacity-60">
          <SendHorizontal size={18} />
        </button>
      </form>
      <p className="text-xs text-muted-foreground">Câu hỏi và số liệu liên quan được gửi tới Google Gemini để trả lời. Kết quả có thể sai, hãy đối chiếu trước khi quyết định.</p>
    </div>
  );
}
