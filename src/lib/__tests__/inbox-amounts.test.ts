import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseInboxMessage } from "../inbox-parser";

const read = (text: string) => {
  const r = parseInboxMessage(text, { source: "TELEGRAM" });
  return r && [r.amount, r.type, r.note];
};

describe("số tiền trong tin nhắn nhanh", () => {
  it("đọc đủ số có hai dấu hàng nghìn", () => {
    assert.deepEqual(read("mua tủ 2.500.000"), [2_500_000, "EXPENSE", "mua tủ"]);
    assert.deepEqual(read("mua tủ 2,500,000đ"), [2_500_000, "EXPENSE", "mua tủ"]);
    assert.deepEqual(read("ăn trưa 65.000"), [65_000, "EXPENSE", "ăn trưa"]);
  });
  it("không nhầm số điện thoại, số lượng, năm với số tiền", () => {
    assert.equal(read("trả An 0901234567 50k")?.[0], 50_000);
    assert.equal(read("bún 2 tô 90k")?.[0], 90_000);
    assert.equal(read("vé xem phim 2026 120.000")?.[0], 120_000);
    assert.equal(read("bún 2 tô"), null);
  });
  it("giữ các dạng viết tắt", () => {
    assert.deepEqual(read("+lương 18tr"), [18_000_000, "INCOME", "lương"]);
    assert.equal(read("sửa xe 1tr25")?.[0], 1_250_000);
    assert.equal(read("sửa xe 1,5 triệu")?.[0], 1_500_000);
    assert.equal(read("nước 45k5")?.[0], 45_500);
    assert.equal(read("cafe -45k")?.[0], 45_000);
    assert.equal(read("tiền nhà 5000000")?.[0], 5_000_000);
  });
});
