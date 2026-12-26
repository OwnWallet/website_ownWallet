import test from "node:test";
import assert from "node:assert/strict";
import { isSafeEvidenceDataUrl, MAX_EVIDENCE_DATA_URL_LENGTH, sniffImageMime } from "../evidence";
import { decryptSecret, encryptSecret, isEncrypted } from "../secret-box";
import { fingerprintPassword } from "../session-version";
import { isZipSizeSafe } from "../ai/zip-guard";
import { LoginSchema, RegisterSchema } from "../../schemas/auth";
import { ChangePasswordSchema, SetPasswordSchema, UpdateProfileSchema } from "../../schemas/settings";
import { TransactionSchema } from "../../schemas/transaction";
import { importStorageKey, purgeOtherUsersImportStorage, readImportStorage, writeImportStorage } from "../../app/(app)/import/import-storage";
import * as XLSX from "xlsx";

const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40)]);
const dataUrl = (mime: string, buf: Buffer) => `data:${mime};base64,${buf.toString("base64")}`;

test("evidence: chỉ nhận ảnh raster có nội dung thật", () => {
  assert.equal(isSafeEvidenceDataUrl(dataUrl("image/png", png)), true);
  assert.equal(isSafeEvidenceDataUrl(dataUrl("image/jpeg", Buffer.from("ffd8ffe000104a464946", "hex"))), true);
  const bad = [
    "/api/uploads/other-user.png",
    "https://evil.example/track.png",
    "javascript:alert(1)",
    dataUrl("image/svg+xml", Buffer.from("<svg onload=alert(1)>")),
    dataUrl("text/html", Buffer.from("<script>")),
    dataUrl("image/png", Buffer.from("<script>alert(1)</script>")),
    dataUrl("image/png", png) + '"><script>',
    "data:image/png;base64,",
    dataUrl("image/png", png) + "A".repeat(MAX_EVIDENCE_DATA_URL_LENGTH),
  ];
  for (const v of bad) assert.equal(isSafeEvidenceDataUrl(v), false, v.slice(0, 60));
  assert.equal(sniffImageMime(new Uint8Array()), null);
});

test("TransactionSchema: chuỗi rỗng = không có ảnh, chặn đường dẫn ảnh của người khác", () => {
  const base = { amount: "1000", type: "EXPENSE", categoryId: "c1", recordedAt: "2026-01-01" };
  const empty = TransactionSchema.safeParse({ ...base, evidenceUrl: "" });
  assert.equal(empty.success, true, JSON.stringify(empty.error?.issues));
  assert.equal(empty.data?.evidenceUrl, null);
  assert.equal(TransactionSchema.safeParse({ ...base, evidenceUrl: "/api/uploads/a.png" }).success, false);
});

test("email được chuẩn hóa chữ thường, bỏ khoảng trắng", () => {
  assert.equal(LoginSchema.parse({ email: "  Ten@Example.COM ", password: "123456" }).email, "ten@example.com");
  const reg = RegisterSchema.parse({ name: "Ab", email: "A@X.com", password: "12345678", confirmPassword: "12345678" });
  assert.equal(reg.email, "a@x.com");
});

test("mật khẩu: giới hạn 72 byte; đặt mật khẩu sau đăng nhập Google không cần mật khẩu cũ", () => {
  const viet = "ộ".repeat(30); // 90 byte
  assert.equal(ChangePasswordSchema.safeParse({ oldPassword: "x", newPassword: viet, confirmPassword: viet }).success, false);
  const next = { newPassword: "12345678", confirmPassword: "12345678" };
  assert.equal(ChangePasswordSchema.safeParse(next).success, false);
  assert.equal(SetPasswordSchema.safeParse(next).success, true);
  assert.equal(UpdateProfileSchema.safeParse({ name: "A", timezone: "Mars/Base" }).success, false);
});

test("secret-box: mã hóa, chống sửa và chống hoán đổi khóa", () => {
  const old = process.env.SETTINGS_ENCRYPTION_KEY;
  try {
    process.env.SETTINGS_ENCRYPTION_KEY = "k1";
    const enc = encryptSecret("AIza-secret", "GEMINI_API_KEY");
    assert.equal(isEncrypted(enc), true);
    assert.equal(enc.includes("AIza"), false);
    assert.equal(decryptSecret(enc, "GEMINI_API_KEY"), "AIza-secret");
    assert.equal(decryptSecret(enc, "OTHER"), null);
    const i = enc.length - 5;
    assert.equal(decryptSecret(enc.slice(0, i) + (enc[i] === "A" ? "B" : "A") + enc.slice(i + 1), "GEMINI_API_KEY"), null);
    process.env.SETTINGS_ENCRYPTION_KEY = "k2";
    assert.equal(decryptSecret(enc, "GEMINI_API_KEY"), null);
  } finally {
    if (old === undefined) delete process.env.SETTINGS_ENCRYPTION_KEY;
    else process.env.SETTINGS_ENCRYPTION_KEY = old;
  }
});

test("dấu vân tay phiên đổi khi mật khẩu đổi", () => {
  assert.equal(fingerprintPassword("u", "h1"), fingerprintPassword("u", "h1"));
  assert.notEqual(fingerprintPassword("u", "h1"), fingerprintPassword("u", "h2"));
  assert.notEqual(fingerprintPassword("u", "h1"), fingerprintPassword("v", "h1"));
});

test("zip guard: nhận xlsx thật, chặn zip bomb và zip hỏng", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["a", 1], ["b", 2]]), "S");
  const buf: Buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  assert.equal(isZipSizeSafe(buf), true);
  assert.equal(isZipSizeSafe(buf, 100), false);
  assert.equal(isZipSizeSafe(buf.subarray(0, 200)), false);
  assert.equal(isZipSizeSafe(Buffer.from("a,b\n1,2")), true);
});

test("import storage tách theo người dùng", () => {
  const store: Record<string, string> = {};
  const fake = Object.create({
    getItem: (k: string) => fake[k] ?? null,
    setItem: (k: string, v: string) => void (fake[k] = v),
    removeItem: (k: string) => void delete fake[k],
  });
  Object.assign(fake, store);
  (globalThis as any).sessionStorage = fake;
  try {
    fake.setItem("ownwallet_ai_import_review_v1", "{}");
    fake.setItem("khac", "giu");
    writeImportStorage("review", "A", { phase: "review" });
    writeImportStorage("review", "B", { phase: "review", b: 1 });
    assert.notEqual(importStorageKey("review", "A"), importStorageKey("review", "B"));
    purgeOtherUsersImportStorage("B");
    assert.equal(readImportStorage("review", "A"), null);
    assert.deepEqual(readImportStorage("review", "B"), { phase: "review", b: 1 });
    assert.deepEqual(Object.keys(fake).sort(), [importStorageKey("review", "B"), "khac"].sort());
  } finally {
    delete (globalThis as any).sessionStorage;
  }
});
