"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  Check,
  Copy,
  Inbox,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Send,
  Trash2,
  Unlink,
  Webhook,
} from "lucide-react";
import {
  createApiTokenAction,
  generateTelegramLinkCodeAction,
  revokeApiTokenAction,
  sendTelegramTestAction,
  unlinkTelegramAction,
  type IntegrationsSnapshot,
} from "@/actions/integrations";

interface Props {
  initial: IntegrationsSnapshot;
}

export function IntegrationsSection({ initial }: Props) {
  const [tokens, setTokens] = useState(initial.tokens);
  const [tokenName, setTokenName] = useState("");
  const [creatingToken, setCreatingToken] = useState(false);
  const [newRawToken, setNewRawToken] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const [tgLinked, setTgLinked] = useState(initial.telegram.linked);
  const [linkCode, setLinkCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [testingTg, setTestingTg] = useState(false);
  const [unlinkingTg, setUnlinkingTg] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const webhookPath = "/api/webhook/ingest";

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success("Đã sao chép");
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      toast.error("Không thể sao chép tự động");
    }
  }

  async function handleCreateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!tokenName.trim()) return;
    setCreatingToken(true);
    const res = await createApiTokenAction(tokenName.trim());
    setCreatingToken(false);
    if ("error" in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ("token" in res && res.token && res.id && res.name) {
      setNewRawToken(res.token);
      setTokens((prev) => [{ id: res.id!, name: res.name!, createdAt: new Date().toISOString(), lastUsedAt: null }, ...prev]);
      setTokenName("");
      toast.success("Đã tạo khóa API mới — hãy sao chép ngay vì chỉ hiển thị một lần.");
    }
  }

  async function handleRevoke(id: string) {
    setRevokingId(id);
    const res = await revokeApiTokenAction(id);
    setRevokingId(null);
    if ("error" in res && res.error) {
      toast.error(res.error);
      return;
    }
    setTokens((prev) => prev.filter((t) => t.id !== id));
    toast.success("Đã thu hồi khóa API");
  }

  async function handleGenerateTgCode() {
    setGeneratingCode(true);
    const res = await generateTelegramLinkCodeAction();
    setGeneratingCode(false);
    if ("error" in res && res.error) {
      toast.error(res.error);
      return;
    }
    if ("code" in res && res.code && res.expiresAt) {
      setLinkCode({ code: res.code, expiresAt: res.expiresAt });
    }
  }

  async function handleTestTg() {
    setTestingTg(true);
    const res = await sendTelegramTestAction();
    setTestingTg(false);
    if ("error" in res && res.error) toast.error(res.error);
    else toast.success("Đã gửi tin nhắn thử tới Telegram của bạn");
  }

  async function handleUnlinkTg() {
    setUnlinkingTg(true);
    const res = await unlinkTelegramAction();
    setUnlinkingTg(false);
    if ("success" in res && res.success) {
      setTgLinked(false);
      setLinkCode(null);
      toast.success("Đã hủy liên kết Telegram");
    }
  }

  const shortcutSnippet = JSON.stringify(
    { text: "TK 1903... -55,000VND ND: An trua", autoApprove: false },
    null,
    2
  );

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Webhook size={18} className="text-primary" />
          <h2 className="text-lg font-bold">Tích hợp Webhook &amp; Telegram Bot</h2>
        </div>
        <Link
          href="/inbox"
          className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-elevated border border-border-strong hover:border-primary/50 text-foreground"
        >
          <Inbox size={14} className="text-primary" />
          Hộp thư chờ duyệt
          {initial.pendingInboxCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-primary text-primary-foreground">
              {initial.pendingInboxCount}
            </span>
          )}
        </Link>
      </div>

      {/* 1. API Token cho iOS Shortcuts / MacroDroid / Email Forwarding */}
      <div className="card p-5 space-y-4">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <KeyRound size={15} className="text-primary" /> Webhook nhận biến động số dư (iOS Shortcuts / MacroDroid / Email)
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Gửi <code className="px-1 py-0.5 rounded bg-elevated font-mono">POST {webhookPath}</code> với header{" "}
            <code className="px-1 py-0.5 rounded bg-elevated font-mono">Authorization: Bearer &lt;API_TOKEN&gt;</code>. Tin nhắn ngân hàng hoặc ghi nhanh sẽ tự bóc tách vào{" "}
            <Link href="/inbox" className="text-primary font-semibold hover:underline">
              Hộp thư chờ duyệt
            </Link>{" "}
            (hoặc ghi thẳng nếu truyền <code className="px-1 py-0.5 rounded bg-elevated font-mono">autoApprove: true</code>).
          </p>
        </div>

        <form onSubmit={handleCreateToken} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Tên khóa (VD: iPhone Shortcuts, MacroDroid SMS...)"
            maxLength={60}
            required
            className="flex-1 min-w-[200px] bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
          <button
            type="submit"
            disabled={creatingToken}
            className="btn-primary py-2 px-4 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {creatingToken ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            Tạo khóa API
          </button>
        </form>

        {newRawToken && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
            <p className="text-xs font-bold text-amber-950">
              Khóa API mới (chỉ hiển thị đúng 1 lần — hãy sao chép và cất ngay):
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 text-xs font-mono bg-white border border-amber-200 rounded-lg px-3 py-2 break-all text-slate-900">
                {newRawToken}
              </code>
              <button
                type="button"
                onClick={() => copyText("new-token", newRawToken)}
                className="btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {copiedKey === "new-token" ? <Check size={13} /> : <Copy size={13} />} Sao chép
              </button>
            </div>
          </div>
        )}

        {tokens.length > 0 && (
          <ul className="divide-y divide-border border border-border rounded-xl overflow-hidden">
            {tokens.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-elevated/40 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground truncate">{t.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Tạo ngày {new Date(t.createdAt).toLocaleDateString("vi-VN")}
                    {t.lastUsedAt ? ` · Dùng gần nhất ${new Date(t.lastUsedAt).toLocaleString("vi-VN")}` : " · Chưa sử dụng"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={revokingId === t.id}
                  onClick={() => handleRevoke(t.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 font-semibold cursor-pointer"
                >
                  {revokingId === t.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />} Thu hồi
                </button>
              </li>
            ))}
          </ul>
        )}

        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer font-semibold text-foreground">Xem mẫu JSON gửi từ iOS Shortcuts / MacroDroid</summary>
          <pre className="mt-2 p-3 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-[11px] leading-relaxed">
{`POST ${webhookPath}
Authorization: Bearer ow_your_token_here
Content-Type: application/json

${shortcutSnippet}`}
          </pre>
        </details>
      </div>

      {/* 2. Telegram Bot 2 chiều */}
      <div className="card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
              <Send size={15} className="text-primary" /> Telegram Bot hai chiều
            </h3>
            <p className="text-xs text-muted-foreground">
              Nhắn <code className="px-1 py-0.5 rounded bg-elevated font-mono">cafe 45k</code> hoặc{" "}
              <code className="px-1 py-0.5 rounded bg-elevated font-mono">!ăn trưa 60k</code> để ghi chi tiêu từ Telegram; gõ{" "}
              <code className="px-1 py-0.5 rounded bg-elevated font-mono">/thang</code>,{" "}
              <code className="px-1 py-0.5 rounded bg-elevated font-mono">/ngansach</code> để tra cứu nhanh.
            </p>
          </div>
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
              tgLinked
                ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                : "bg-slate-100 text-slate-700 border-slate-200"
            }`}
          >
            {tgLinked ? "Đã liên kết" : "Chưa liên kết"}
          </span>
        </div>

        {!initial.telegram.configured && (
          <p className="text-xs p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
            Máy chủ chưa thiết lập <code className="font-mono">TELEGRAM_BOT_TOKEN</code> và{" "}
            <code className="font-mono">TELEGRAM_WEBHOOK_SECRET</code>. Bạn vẫn có thể tạo mã liên kết sẵn, sau khi cấu hình bot và đăng ký webhook{" "}
            <code className="font-mono">/api/telegram/webhook</code> sẽ hoạt động ngay.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {tgLinked ? (
            <>
              <button
                type="button"
                disabled={testingTg}
                onClick={handleTestTg}
                className="btn-secondary py-2 px-3.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {testingTg ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                Gửi tin nhắn thử
              </button>
              <button
                type="button"
                disabled={unlinkingTg}
                onClick={handleUnlinkTg}
                className="py-2 px-3.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {unlinkingTg ? <Loader2 size={13} className="animate-spin" /> : <Unlink size={13} />}
                Hủy liên kết
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={generatingCode}
              onClick={handleGenerateTgCode}
              className="btn-primary py-2 px-4 text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              {generatingCode ? <Loader2 size={13} className="animate-spin" /> : <Link2 size={13} />}
              Tạo mã liên kết Telegram
            </button>
          )}
        </div>

        {linkCode && !tgLinked && (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-border-strong space-y-2 text-xs">
            <p className="font-semibold text-foreground">
              Gửi lệnh sau cho bot Telegram của bạn (hiệu lực 15 phút):
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="px-3 py-2 rounded-lg bg-white border border-border-strong font-mono text-sm font-bold text-foreground">
                /link {linkCode.code}
              </code>
              <button
                type="button"
                onClick={() => copyText("tg-cmd", `/link ${linkCode.code}`)}
                className="btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === "tg-cmd" ? <Check size={13} /> : <Copy size={13} />} Sao chép lệnh
              </button>
              {initial.telegram.botUsername && (
                <a
                  href={`https://t.me/${initial.telegram.botUsername}?start=${encodeURIComponent(linkCode.code)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-primary py-2 px-3 text-xs inline-flex items-center gap-1"
                >
                  Mở @{initial.telegram.botUsername}
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
