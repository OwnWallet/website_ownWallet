import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseInboxMessage, parseVietnameseAmount } from "../inbox-parser";
import { API_TOKEN_PREFIX, generateApiToken, hashApiToken } from "../api-token";
import { generateOneTimeCode, hashOneTimeCode } from "../one-time-code";
import { escapeHtml, verifyTelegramWebhookSecret } from "../telegram";

describe("parseVietnameseAmount", () => {
  it("đọc đúng viết tắt k, tr và dạng ghép 2tr5 / 45k5", () => {
    assert.equal(parseVietnameseAmount("45k"), 45_000);
    assert.equal(parseVietnameseAmount("45k5"), 45_500);
    assert.equal(parseVietnameseAmount("2tr5"), 2_500_000);
    assert.equal(parseVietnameseAmount("1tr25"), 1_250_000);
    assert.equal(parseVietnameseAmount("1.5tr"), 1_500_000);
    assert.equal(parseVietnameseAmount("1.250.000"), 1_250_000);
    assert.equal(parseVietnameseAmount("1,250,000.50"), 1_250_000.5);
    assert.equal(parseVietnameseAmount("0"), null);
    assert.equal(parseVietnameseAmount("abc"), null);
  });
});

describe("parseInboxMessage", () => {
  const fixedNow = new Date("2026-12-26T08:00:00Z");

  it("bóc tách đúng SMS biến động số dư ngân hàng VN", () => {
    const tpb = parseInboxMessage(
      "(TPBank): 26/12/26 14:20 TK: xxxx1234 PS: -45.000VND SD: 10.000.000VND ND: HIGHLANDS COFFEE",
      { source: "WEBHOOK", now: fixedNow }
    );
    assert.ok(tpb);
    assert.equal(tpb.type, "EXPENSE");
    assert.equal(tpb.amount, 45_000);
    assert.equal(tpb.accountHint, "1234");
    assert.equal(tpb.bankHint, "TPBank");
    assert.match(tpb.note, /HIGHLANDS COFFEE/);
    assert.equal(tpb.isBankAlert, true);

    const mb = parseInboxMessage(
      "TK 0912xxx8899|GD: +18,000,000VND 01/12/26 09:00|SD: 25,000,000VND|ND: LUONG THANG 12",
      { source: "WEBHOOK", now: fixedNow }
    );
    assert.ok(mb);
    assert.equal(mb.type, "INCOME");
    assert.equal(mb.amount, 18_000_000);
    assert.equal(mb.accountHint, "8899");
    assert.match(mb.note, /LUONG THANG 12/);
  });

  it("bóc tách đúng tin nhắn ghi nhanh tiếng Việt", () => {
    const cafe = parseInboxMessage("cafe sáng 45k", { source: "TELEGRAM", now: fixedNow, ref: "tg:1:10" });
    assert.ok(cafe);
    assert.equal(cafe.type, "EXPENSE");
    assert.equal(cafe.amount, 45_000);
    assert.equal(cafe.note, "cafe sáng");

    const salary = parseInboxMessage("+lương tháng 12 18tr5", { source: "TELEGRAM", now: fixedNow, ref: "tg:1:11" });
    assert.ok(salary);
    assert.equal(salary.type, "INCOME");
    assert.equal(salary.amount, 18_500_000);

    const lunch = parseInboxMessage("ăn trưa 65.000", { source: "TELEGRAM", now: fixedNow, ref: "tg:1:12" });
    assert.ok(lunch);
    assert.equal(lunch.type, "EXPENSE");
    assert.equal(lunch.amount, 65_000);
    assert.equal(lunch.note, "ăn trưa");

    assert.equal(parseInboxMessage("xin chào bot", { source: "TELEGRAM", now: fixedNow }), null);
  });

  it("tạo dedupeKey ổn định để chống trùng webhook", () => {
    const a = parseInboxMessage("TK xxxx1234 PS: -55.000VND ND: COM TRUA", { source: "WEBHOOK", now: fixedNow });
    const b = parseInboxMessage("TK xxxx1234   PS: -55.000VND ND: COM TRUA", { source: "WEBHOOK", now: fixedNow });
    assert.ok(a && b);
    assert.equal(a.dedupeKey, b.dedupeKey);
  });
});

describe("API token & One-Time Code helpers", () => {
  it("sinh API token có tiền tố ow_ và băm SHA-256 nhất quán", () => {
    const t1 = generateApiToken();
    const t2 = generateApiToken();
    assert.ok(t1.startsWith(API_TOKEN_PREFIX));
    assert.notEqual(t1, t2);
    assert.equal(hashApiToken(t1), hashApiToken(` ${t1} `));
    assert.equal(hashApiToken(t1).length, 64);
  });

  it("sinh mã Telegram 8 ký tự dễ nhập và token reset mật khẩu dài", () => {
    const tg = generateOneTimeCode("TELEGRAM_LINK");
    assert.match(tg, /^[A-Z2-9]{8}$/);
    const pw = generateOneTimeCode("PASSWORD_RESET");
    assert.ok(pw.length >= 32);
    assert.equal(hashOneTimeCode(tg), hashOneTimeCode(tg));
  });

  it("xác thực Telegram webhook secret fail-closed và escape HTML an toàn", () => {
    const prev = process.env.TELEGRAM_WEBHOOK_SECRET;
    try {
      process.env.TELEGRAM_WEBHOOK_SECRET = "super-secret-123";
      assert.equal(verifyTelegramWebhookSecret(new Headers({ "x-telegram-bot-api-secret-token": "super-secret-123" })), true);
      assert.equal(verifyTelegramWebhookSecret(new Headers({ "x-telegram-bot-api-secret-token": "wrong" })), false);
      assert.equal(verifyTelegramWebhookSecret(new Headers()), false);
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
      assert.equal(verifyTelegramWebhookSecret(new Headers({ "x-telegram-bot-api-secret-token": "anything" })), false);
    } finally {
      if (prev !== undefined) process.env.TELEGRAM_WEBHOOK_SECRET = prev;
      else delete process.env.TELEGRAM_WEBHOOK_SECRET;
    }
    assert.equal(escapeHtml("<script>&\"</script>"), "&lt;script&gt;&amp;\"&lt;/script&gt;");
  });
});
