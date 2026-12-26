export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendEmailResult {
  sent: boolean;
  provider?: "resend" | "dev-console";
  error?: string;
}

/**
 * Gửi email qua Resend API (không cần thêm thư viện ngoài).
 * Cấu hình RESEND_API_KEY và EMAIL_FROM trong biến môi trường để kích hoạt trên production.
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim() || "OwnWallet <noreply@ownwallet.local>";

  if (!apiKey) {
    if (process.env.NODE_ENV !== "production") {
      console.info(`[mailer:dev] To: ${input.to}\nSubject: ${input.subject}\n${input.text}`);
      return { sent: true, provider: "dev-console" };
    }
    return { sent: false, error: "Máy chủ chưa cấu hình RESEND_API_KEY để gửi email." };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error("[mailer] Resend API error:", res.status, body.slice(0, 200));
      return { sent: false, error: "Không thể gửi email lúc này. Vui lòng thử lại sau." };
    }

    return { sent: true, provider: "resend" };
  } catch (err) {
    console.error("[mailer] Network error:", (err as Error)?.message);
    return { sent: false, error: "Không thể kết nối dịch vụ gửi email." };
  }
}

export function isMailerConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim()) || process.env.NODE_ENV !== "production";
}
