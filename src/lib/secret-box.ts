import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";

/**
 * Mã hóa giá trị bí mật trước khi lưu DB (AES-256-GCM).
 * Khóa lấy từ SETTINGS_ENCRYPTION_KEY, nếu không có thì AUTH_SECRET / NEXTAUTH_SECRET.
 * Đổi khóa này = giá trị cũ không giải mã được nữa, cần nhập lại trong Cài đặt.
 */
const PREFIX = "enc:v1:";

function getKey(): Buffer | null {
  const secret = process.env.SETTINGS_ENCRYPTION_KEY || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  return secret ? createHash("sha256").update(`ownwallet:settings:${secret}`).digest() : null;
}

export function isEncrypted(value: string): boolean {
  return value.startsWith(PREFIX);
}

/** @param context gắn với bản mã (VD tên cấu hình) để không thể hoán đổi giá trị giữa 2 khóa */
export function encryptSecret(plain: string, context: string): string {
  const key = getKey();
  if (!key) throw new Error("Thiếu AUTH_SECRET (hoặc SETTINGS_ENCRYPTION_KEY) để mã hóa cấu hình");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** null = sai khóa hoặc dữ liệu bị sửa */
export function decryptSecret(value: string, context: string): string | null {
  const key = getKey();
  if (!key || !isEncrypted(value)) return null;
  try {
    const raw = Buffer.from(value.slice(PREFIX.length), "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 })
      .setAAD(Buffer.from(context))
      .setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
