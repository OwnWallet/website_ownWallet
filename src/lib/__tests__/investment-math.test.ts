import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allocation, portfolioSummary, xirr, type Holding } from "../investment-math";

const d = (s: string) => new Date(`${s}T00:00:00+07:00`);

describe("xirr", () => {
  it("gửi 100, sau đúng 1 năm nhận 112 là 12%/năm", () => {
    const r = xirr([{ at: d("2025-01-01"), amount: -100 }, { at: d("2026-01-01"), amount: 112 }])!;
    assert.ok(Math.abs(r - 0.12) < 1e-9);
  });
  it("lỗ thì âm; dưới 90 ngày hoặc thiếu chiều tiền thì không tính", () => {
    assert.ok(xirr([{ at: d("2025-01-01"), amount: -100 }, { at: d("2026-01-01"), amount: 80 }])! < 0);
    assert.equal(xirr([{ at: d("2025-01-01"), amount: -100 }, { at: d("2025-02-01"), amount: 112 }]), null);
    assert.equal(xirr([{ at: d("2025-01-01"), amount: -100 }]), null);
  });
});

describe("portfolioSummary", () => {
  it("phí, thuế và cổ tức vào đúng chỗ", () => {
    const h: Holding = {
      quantity: 50,
      buyPrice: 10.1,
      currentPrice: 12,
      logs: [
        { action: "BUY", quantity: 100, price: 10, feeAmount: 10, taxAmount: 0, realizedPnl: null, recordedAt: d("2025-01-01") },
        { action: "SELL", quantity: 50, price: 12, feeAmount: 5, taxAmount: 5, realizedPnl: 85, recordedAt: d("2025-06-01") },
      ],
      cashIncomes: [{ amount: 20, recordedAt: d("2025-07-01") }],
    };
    const s = portfolioSummary([h], d("2026-01-01"));
    assert.deepEqual([s.invested, s.value, s.unrealized, s.realized, s.income], [505, 600, 95, 85, 20]);
    assert.ok(s.xirr! > 0.2);
  });
});

describe("allocation", () => {
  it("tính số tiền cần mua bán để về tỷ lệ", () => {
    const rows = allocation([{ assetType: "STOCK", value: 700 }, { assetType: "STOCK", value: 100 }, { assetType: "GOLD", value: 200 }], new Map([["STOCK", 60], ["BOND", 40]]));
    assert.deepEqual(rows.map((r) => [r.assetType, r.percent, r.target, r.rebalance]), [["STOCK", 80, 60, -200], ["GOLD", 20, 0, -200], ["BOND", 0, 40, 400]]);
  });
  it("chưa đặt tỷ lệ thì không gợi ý", () => {
    assert.equal(allocation([{ assetType: "GOLD", value: 1 }], new Map())[0].rebalance, null);
  });
});
