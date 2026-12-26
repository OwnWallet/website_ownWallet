/** Mã VietQR (Napas 247, chuẩn EMVCo) để quét bằng app ngân hàng. Tạo ngay trên máy, không gọi dịch vụ ngoài. */

export const BANKS: { bin: string; name: string }[] = [
  ["970436", "Vietcombank"], ["970418", "BIDV"], ["970415", "VietinBank"], ["970405", "Agribank"], ["970407", "Techcombank"],
  ["970422", "MBBank"], ["970416", "ACB"], ["970432", "VPBank"], ["970423", "TPBank"], ["970403", "Sacombank"],
  ["970437", "HDBank"], ["970441", "VIB"], ["970443", "SHB"], ["970431", "Eximbank"], ["970426", "MSB"], ["970448", "OCB"],
  ["970429", "SCB"], ["970454", "Bản Việt"], ["970409", "Bac A Bank"], ["970412", "PVcomBank"], ["970419", "NCB"],
  ["970400", "SaigonBank"], ["546034", "Cake by VPBank"], ["963388", "Timo"],
].map(([bin, name]) => ({ bin, name }));

const plain = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D");

/** Đoán mã ngân hàng từ tên người dùng nhập ở ví ("TPBank - TK 2") */
export function guessBankBin(name: string | null | undefined): string {
  const key = plain(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!key) return "";
  const hits = BANKS.filter((b) => {
    const bank = plain(b.name).toLowerCase().replace(/[^a-z0-9]/g, "");
    return key.includes(bank) || key.includes(bank.replace(/bank$/, "") + "bank");
  });
  return hits.sort((a, b) => b.name.length - a.name.length)[0]?.bin ?? "";
}

/** CRC-16/CCITT-FALSE */
export function crc16(text: string): string {
  let crc = 0xffff;
  for (let i = 0; i < text.length; i++) {
    crc ^= text.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

const field = (id: string, value: string) => id + String(value.length).padStart(2, "0") + value;

/** Nội dung chuyển khoản: không dấu, chỉ chữ số và dấu cách, tối đa 25 ký tự để mọi ngân hàng nhận */
export const qrMemo = (text: string) =>
  plain(text).replace(/[^A-Za-z0-9 ]/g, " ").replace(/ +/g, " ").trim().slice(0, 25).trim();

export function vietQrPayload(input: { bin: string; account: string; amount: number; memo?: string }): string | null {
  const account = input.account.replace(/[^A-Za-z0-9]/g, "");
  const amount = Math.round(input.amount);
  if (!/^\d{6}$/.test(input.bin) || account.length < 4 || account.length > 19 || !(amount >= 0) || amount >= 1e13) return null;
  const memo = qrMemo(input.memo ?? "");
  const body =
    field("00", "01") +
    field("01", amount > 0 ? "12" : "11") +
    field("38", field("00", "A000000727") + field("01", field("00", input.bin) + field("01", account)) + field("02", "QRIBFTTA")) +
    field("53", "704") +
    (amount > 0 ? field("54", String(amount)) : "") +
    field("58", "VN") +
    (memo ? field("62", field("08", memo)) : "") +
    "6304";
  return body + crc16(body);
}
