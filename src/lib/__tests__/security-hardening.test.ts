import test from "node:test";
import assert from "node:assert/strict";
import { rateLimit, resetRateLimit, getClientIp, formatRetryAfter } from "../rate-limit";
import { getAdminEmails, isAdminEmail } from "../admin-emails";
import { LoginSchema, RegisterSchema } from "../../schemas/auth";
import { ChangePasswordSchema } from "../../schemas/settings";
import { ConfirmImportSchema, MAX_CONFIRM_IMPORT_ROWS } from "../../schemas/ai-import";

test("rateLimit", async (t) => {
  await t.test("allows up to the limit then blocks within the window", () => {
    const key = "test:basic";
    const now = 1_000_000;
    for (let i = 0; i < 3; i++) assert.equal(rateLimit(key, 3, 1000, now).ok, true);
    const blocked = rateLimit(key, 3, 1000, now + 10);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.retryAfterMs, 990);
  });

  await t.test("resets after the window expires", () => {
    const key = "test:window";
    const now = 2_000_000;
    rateLimit(key, 1, 1000, now);
    assert.equal(rateLimit(key, 1, 1000, now + 500).ok, false);
    assert.equal(rateLimit(key, 1, 1000, now + 1000).ok, true);
  });

  await t.test("resetRateLimit clears the counter", () => {
    const key = "test:reset";
    rateLimit(key, 1, 60_000);
    assert.equal(rateLimit(key, 1, 60_000).ok, false);
    resetRateLimit(key);
    assert.equal(rateLimit(key, 1, 60_000).ok, true);
  });

  await t.test("keys are independent", () => {
    rateLimit("test:a", 1, 60_000);
    assert.equal(rateLimit("test:b", 1, 60_000).ok, true);
  });
});

test("getClientIp & formatRetryAfter", () => {
  assert.equal(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1" })), "1.2.3.4");
  assert.equal(getClientIp(new Headers({ "x-real-ip": "5.6.7.8" })), "5.6.7.8");
  assert.equal(getClientIp(new Headers()), "unknown");
  assert.equal(getClientIp(undefined), "unknown");
  assert.equal(formatRetryAfter(30_000), "30 giây");
  assert.equal(formatRetryAfter(14 * 60_000 + 1), "15 phút");
});

test("admin emails", async (t) => {
  await t.test("ADMIN_EMAILS takes priority, case-insensitive", () => {
    const env = { ADMIN_EMAILS: " Admin@Example.com ", ALLOWED_EMAILS: "user@example.com" };
    assert.deepEqual(getAdminEmails(env), ["admin@example.com"]);
    assert.equal(isAdminEmail("ADMIN@example.com", env), true);
    assert.equal(isAdminEmail("user@example.com", env), false);
  });

  await t.test("falls back to ALLOWED_EMAILS when ADMIN_EMAILS is empty", () => {
    const env = { ADMIN_EMAILS: "", ALLOWED_EMAILS: "a@x.com,b@x.com" };
    assert.equal(isAdminEmail("b@x.com", env), true);
  });

  await t.test("nobody is admin when both lists are empty (open registration)", () => {
    assert.equal(isAdminEmail("anyone@x.com", {}), false);
    assert.equal(isAdminEmail(null, { ADMIN_EMAILS: "a@x.com" }), false);
  });
});

test("password rules", async (t) => {
  await t.test("login still accepts existing 6-char passwords", () => {
    assert.equal(LoginSchema.safeParse({ email: "a@x.com", password: "123456" }).success, true);
  });

  await t.test("login rejects absurdly long passwords", () => {
    assert.equal(LoginSchema.safeParse({ email: "a@x.com", password: "x".repeat(129) }).success, false);
  });

  await t.test("register requires 8-72 chars", () => {
    const base = { name: "Test", email: "a@x.com" };
    assert.equal(RegisterSchema.safeParse({ ...base, password: "1234567", confirmPassword: "1234567" }).success, false);
    assert.equal(RegisterSchema.safeParse({ ...base, password: "12345678", confirmPassword: "12345678" }).success, true);
    const long = "x".repeat(73);
    assert.equal(RegisterSchema.safeParse({ ...base, password: long, confirmPassword: long }).success, false);
  });

  await t.test("change password requires 8+ chars", () => {
    assert.equal(
      ChangePasswordSchema.safeParse({ oldPassword: "old", newPassword: "1234567", confirmPassword: "1234567" }).success,
      false
    );
    assert.equal(
      ChangePasswordSchema.safeParse({ oldPassword: "old", newPassword: "12345678", confirmPassword: "12345678" }).success,
      true
    );
  });
});

test("ConfirmImportSchema limits", async (t) => {
  const row = { amount: 50000, type: "EXPENSE", categoryName: "Ăn uống", recordedAt: "2026-12-05T10:00:00+07:00" };

  await t.test("accepts a normal row", () => {
    assert.equal(ConfirmImportSchema.safeParse({ transactions: [row] }).success, true);
  });

  await t.test("rejects invalid recordedAt", () => {
    assert.equal(ConfirmImportSchema.safeParse({ transactions: [{ ...row, recordedAt: "not-a-date" }] }).success, false);
  });

  await t.test("rejects oversized strings", () => {
    assert.equal(ConfirmImportSchema.safeParse({ transactions: [{ ...row, categoryName: "x".repeat(101) }] }).success, false);
    assert.equal(ConfirmImportSchema.safeParse({ transactions: [{ ...row, note: "x".repeat(2001) }] }).success, false);
  });

  await t.test("rejects too many rows", () => {
    const rows = Array.from({ length: MAX_CONFIRM_IMPORT_ROWS + 1 }, () => row);
    assert.equal(ConfirmImportSchema.safeParse({ transactions: rows }).success, false);
  });
});
