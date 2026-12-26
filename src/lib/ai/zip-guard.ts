/**
 * Chặn "zip bomb": file .xlsx là file ZIP, vài MB có thể giải nén thành nhiều GB và làm sập server.
 * Cộng dung lượng sau giải nén khai báo trong central directory, không cần giải nén.
 */
export const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;
const MAX_ENTRIES = 5_000;

/** @returns true nếu file KHÔNG phải ZIP, hoặc là ZIP có tổng dung lượng giải nén chấp nhận được */
export function isZipSizeSafe(buf: Buffer, maxBytes = MAX_UNZIPPED_BYTES): boolean {
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) return true;

  // End of central directory nằm trong 64KB + 22 byte cuối file
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return false;

  const count = buf.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) return false;
  let offset = buf.readUInt32LE(eocd + 16);
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) return false;
    // 0xFFFFFFFF = ZIP64 (≥ 4GB) → tự vượt ngưỡng
    total += buf.readUInt32LE(offset + 24);
    if (total > maxBytes) return false;
    offset += 46 + buf.readUInt16LE(offset + 28) + buf.readUInt16LE(offset + 30) + buf.readUInt16LE(offset + 32);
  }
  return true;
}
