"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, Mic, Sparkles, Square } from "lucide-react";
import { toast } from "sonner";
import { captureReceipt, captureText, type CapturedTx } from "@/actions/capture";
import { compressImage } from "@/components/ui/evidence-upload";
import { cn } from "@/lib/utils";

function speechApi(): (new () => any) | null {
  if (typeof window === "undefined") return null;
  const w = window as any;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Gõ, nói hoặc chụp hóa đơn để điền sẵn form giao dịch */
export function CaptureBar({ onCaptured }: { onCaptured: (items: CapturedTx[]) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recognition = useRef<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => recognition.current?.abort(), []);

  async function run(work: () => ReturnType<typeof captureText>) {
    setBusy(true);
    try {
      const res = await work();
      if (res.items.length === 0) return void toast.error(res.error ?? "Không đọc được nội dung");
      setText("");
      onCaptured(res.items);
    } catch {
      toast.error("Không đọc được nội dung. Vui lòng thử lại.");
    } finally {
      setBusy(false);
    }
  }

  function toggleListening() {
    if (listening) return void recognition.current?.stop();
    const Api = speechApi();
    if (!Api) return;
    const rec = new Api();
    rec.lang = "vi-VN";
    rec.interimResults = true;
    let heard = "";
    rec.onresult = (e: any) => {
      heard = Array.from(e.results as ArrayLike<any>).map((r) => r[0].transcript).join(" ");
      setText(heard);
    };
    rec.onerror = (e: any) => {
      if (e.error === "not-allowed") toast.error("Trình duyệt chưa được phép dùng micro");
      else if (e.error !== "aborted") toast.error("Không nghe rõ. Hãy thử lại.");
    };
    rec.onend = () => {
      setListening(false);
      if (heard.trim()) run(() => captureText(heard));
    };
    recognition.current = rec;
    rec.start();
    setListening(true);
  }

  const iconButton = "grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-border text-slate-700 hover:bg-muted cursor-pointer disabled:opacity-60";
  return (
    <form
      className="mb-4 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !busy) run(() => captureText(text));
      }}
    >
      <input value={text} onChange={(e) => setText(e.target.value)} disabled={busy} maxLength={500} aria-label="Ghi nhanh bằng một câu"
        placeholder={listening ? "Đang nghe..." : "Ghi nhanh: ăn trưa 65k"} className="form-input min-w-0 flex-1" />
      {text.trim() && !listening ? (
        <button type="submit" disabled={busy} aria-label="Điền vào form" title="Điền vào form" className={iconButton}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
        </button>
      ) : (
        <>
          {speechApi() && (
            <button type="button" disabled={busy} onClick={toggleListening} aria-pressed={listening} aria-label={listening ? "Dừng nghe" : "Nói"} title={listening ? "Dừng nghe" : "Nói"}
              className={cn(iconButton, listening && "border-rose-600 bg-rose-50 text-rose-700")}>
              {listening ? <Square size={14} /> : <Mic size={16} />}
            </button>
          )}
          <button type="button" disabled={busy || listening} onClick={() => fileRef.current?.click()} aria-label="Đọc ảnh hóa đơn" title="Đọc ảnh hóa đơn" className={iconButton}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
          </button>
        </>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) run(async () => captureReceipt(await compressImage(file, 1600, 0.85)));
        }} />
    </form>
  );
}
