import test from "node:test";
import assert from "node:assert/strict";
import { separatorKeyAction, parseSearchAmount } from "../money";
import { formatTransactionNote, parseTransactionNote, extractTagFromNote } from "../constants";
import { isTransfer, findTransferCounterpart } from "../finance";
import { computeNextDate } from "../cash-flow-dates";
import { toVNDateInputValue } from "../utils";

test("currency input separator keys (vi-VN)", () => {
  // "." là phân cách hàng nghìn → bỏ qua (trước đây chèn dấu thập phân: "50.000" thành 50 ₫)
  assert.equal(separatorKeyAction(".", true), "ignore");
  assert.equal(separatorKeyAction(".", false), "ignore");
  assert.equal(separatorKeyAction(",", true), "decimal");
  assert.equal(separatorKeyAction(",", false), "ignore");
  assert.equal(separatorKeyAction("Decimal", true), "decimal");
  assert.equal(separatorKeyAction("5", true), null);
});

test("editing a transfer keeps it a transfer", async (t) => {
  const stored = "[TRANSFER] Chuyển tiền sang Techcombank";

  await t.test("[TRANSFER] is not treated as a user tag", () => {
    assert.equal(extractTagFromNote(stored), null);
    assert.equal(parseTransactionNote(stored).tag, null);
  });

  await t.test("round trip through the edit form keeps the prefix first", () => {
    const parsed = parseTransactionNote(stored);
    const saved = formatTransactionNote({ tag: parsed.tag, description: parsed.description });
    assert.equal(saved, stored);
    assert.equal(isTransfer({ note: saved }), true);
  });

  await t.test("adding a tag to a transfer still keeps [TRANSFER] at the start", () => {
    const saved = formatTransactionNote({ tag: "Tiết kiệm", description: stored });
    assert.equal(saved, "[TRANSFER] [Tag: Tiết kiệm] Chuyển tiền sang Techcombank");
    assert.equal(isTransfer({ note: saved }), true);
    // và đọc lại được tag + mô tả
    const again = parseTransactionNote(saved);
    assert.equal(again.tag, "Tiết kiệm");
    assert.equal(again.description, stored);
  });

  await t.test("legacy corrupted notes are not tagged TRANSFER again", () => {
    assert.equal(formatTransactionNote({ tag: "TRANSFER", description: "abc" }), "abc");
  });

  await t.test("normal notes are unchanged", () => {
    assert.equal(formatTransactionNote({ tag: "Cà phê", description: "Gặp khách" }), "[Tag: Cà phê] Gặp khách");
  });
});

test("findTransferCounterpart", () => {
  const at = new Date("2026-12-01T03:00:00Z");
  const out = { id: "a", note: "[TRANSFER] Chuyển tiền sang B", type: "EXPENSE", amount: "500000", walletId: "w1", recordedAt: at };
  const inn = { id: "b", note: "[TRANSFER] Nhận tiền từ A", type: "INCOME", amount: "500000", walletId: "w2", recordedAt: new Date(at) };
  const fee = { id: "c", note: "Phí chuyển khoản", type: "EXPENSE", amount: "3300", walletId: "w1", recordedAt: at };
  assert.equal(findTransferCounterpart(out, [out, inn, fee])?.id, "b");
  assert.equal(findTransferCounterpart(inn, [out, inn, fee])?.id, "a");
  // khác số tiền / khác thời điểm / không phải chuyển khoản → không ghép
  assert.equal(findTransferCounterpart(out, [{ ...inn, amount: "400000" }]), null);
  assert.equal(findTransferCounterpart(out, [{ ...inn, recordedAt: new Date(at.getTime() + 1000) }]), null);
  assert.equal(findTransferCounterpart(fee, [out, inn]), null);
  // chuyển khoản 1 vế (import sao kê) → không có vế đối ứng
  assert.equal(findTransferCounterpart(out, [out, fee]), null);
  // nhiều ứng viên giống hệt → không đoán
  assert.equal(findTransferCounterpart(out, [inn, { ...inn, id: "d" }]), null);
  // Temporal-like instant
  const instant = { epochMilliseconds: at.getTime(), toString: () => at.toISOString() };
  assert.equal(findTransferCounterpart({ ...out, recordedAt: instant }, [inn])?.id, "b");
});

test("computeNextDate works in Vietnam time regardless of server timezone", async (t) => {
  // 00:00 ngày 1/12/2026 giờ VN = 17:00 30/11 UTC
  const dec1VN = new Date(Date.UTC(2026, 11, 1) - 7 * 3600 * 1000);

  await t.test("monthly on day 1 stays on day 1", () => {
    const { nextDate } = computeNextDate(dec1VN, "MONTHLY", 1);
    assert.equal(nextDate.toISOString(), new Date(Date.UTC(2027, 0, 1) - 7 * 3600 * 1000).toISOString());
  });

  await t.test("monthly clamps to the end of a short month", () => {
    const jan31VN = new Date(Date.UTC(2027, 0, 31) - 7 * 3600 * 1000);
    const { nextDate } = computeNextDate(jan31VN, "MONTHLY", 31);
    assert.equal(toVNDateInputValue(nextDate), "2027-02-28");
  });

  await t.test("quarterly / yearly / weekly", () => {
    assert.equal(toVNDateInputValue(computeNextDate(dec1VN, "QUARTERLY", 1).nextDate), "2027-03-01");
    assert.equal(toVNDateInputValue(computeNextDate(dec1VN, "YEARLY").nextDate), "2027-12-01");
    assert.equal(toVNDateInputValue(computeNextDate(dec1VN, "WEEKLY").nextDate), "2026-12-08");
  });

  await t.test("one-time completes", () => {
    assert.equal(computeNextDate(dec1VN, "ONE_TIME").isCompleted, true);
  });
});

test("toVNDateInputValue uses the Vietnam date, not UTC", () => {
  // 01:30 sáng 5/12 giờ VN = 18:30 ngày 4/12 UTC
  assert.equal(toVNDateInputValue(new Date("2026-12-04T18:30:00Z")), "2026-12-05");
});

test("parseSearchAmount understands how people type amounts", () => {
  assert.equal(parseSearchAmount("50.000"), 50000);
  assert.equal(parseSearchAmount("50,000"), 50000);
  assert.equal(parseSearchAmount("50000"), 50000);
  assert.equal(parseSearchAmount("50k"), 50000);
  assert.equal(parseSearchAmount("1,5tr"), 1500000);
  assert.equal(parseSearchAmount("1.5 triệu"), 1500000);
  assert.equal(parseSearchAmount("2tr"), 2000000);
  assert.equal(parseSearchAmount("120.000đ"), 120000);
  assert.equal(parseSearchAmount("cà phê"), null);
  assert.equal(parseSearchAmount("grab 50k"), null);
});
