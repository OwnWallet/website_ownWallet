/**
 * Kiểm tra ảnh chứng từ — dùng chung cho trình duyệt và server (không phụ thuộc Node).
 *
 * Chỉ nhận ảnh raster dạng data URL base64. KHÔNG nhận:
 *  - SVG (có thể chứa script), javascript:, URL ngoài (ảnh theo dõi)
 *  - đường dẫn /api/uploads/... : route đó cấp quyền xem tệp cho người có giao dịch trỏ tới tên tệp,
 *    nên cho phép gắn đường dẫn tùy ý = đọc được ảnh của người khác (IDOR).
 */

/** Dung lượng ảnh tối đa (3 MB) — Vercel giới hạn body ~4,5 MB, base64 phình thêm 1/3 nên ảnh cần được nén trước */
export const MAX_EVIDENCE_BYTES = 3 * 1024 * 1024;
/** Độ dài tối đa của data URL tương ứng */
export const MAX_EVIDENCE_DATA_URL_LENGTH = Math.ceil(MAX_EVIDENCE_BYTES / 3) * 4 + 64;

const EVIDENCE_DATA_URL = /^data:(image\/(?:jpeg|jpg|png|webp|gif|heic|heif));base64,([A-Za-z0-9+/]+={0,2})$/;

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "mif1", "msf1"]);

/** Nhận diện định dạng ảnh theo magic bytes (không tin phần mở rộng / Content-Type do client gửi). null = không phải ảnh hỗ trợ. */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 8) === "PNG\r\n\x1a\n") return "image/png";
  if (bytes.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "image/gif";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (bytes.length >= 12 && ascii(4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(8, 12))) return "image/heic";
  return null;
}

/** data URL ảnh raster hợp lệ: đúng định dạng, đúng dung lượng và nội dung thật sự là ảnh */
export function isSafeEvidenceDataUrl(value: string): boolean {
  if (value.length > MAX_EVIDENCE_DATA_URL_LENGTH) return false;
  const m = EVIDENCE_DATA_URL.exec(value);
  if (!m) return false;
  // 32 ký tự base64 đầu = 24 byte, đủ để nhận diện mọi định dạng hỗ trợ
  const head = m[2].slice(0, 32);
  try {
    const bin = atob(head.slice(0, head.length - (head.length % 4)));
    return sniffImageMime(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))) !== null;
  } catch {
    return false;
  }
}

/** Đường dẫn xem ảnh của một giao dịch — route tự kiểm tra chủ sở hữu */
export function evidenceViewPath(transactionId: string): string {
  return `/api/evidence/${encodeURIComponent(transactionId)}`;
}
