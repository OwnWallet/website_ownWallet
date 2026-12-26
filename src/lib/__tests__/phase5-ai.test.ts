import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findAnomalies, type AnomalyTx } from "../anomalies";
import { readCapturedItems } from "../ai/capture";

let n = 0;
const tx = (day: string, amount: number, note = "", categoryId = "an"): AnomalyTx => ({ id: String(++n), amount, note, categoryId, walletId: "v", day });

describe("findAnomalies", () => {
  it("báo khoản cùng ngày, cùng tiền, cùng ghi chú; bỏ qua khoản nhỏ hoặc không ghi chú", () => {
    const a = tx("2026-05-10", 90_000, "Bún bò");
    const b = tx("2026-05-10", 90_000, "bún  bò ");
    const found = findAnomalies([a, b, tx("2026-05-10", 5_000, "xe"), tx("2026-05-10", 5_000, "xe"), tx("2026-05-10", 90_000), tx("2026-05-10", 90_000)], "2026-05-12");
    assert.deepEqual(found.map((f) => [f.kind, f.id]), [["DUPLICATE", b.id]]);
  });
  it("báo khoản lớn khác thường khi đã đủ lịch sử", () => {
    const usual = Array.from({ length: 8 }, (_, i) => tx(`2026-05-0${i + 1}`, 100_000, `bữa ${i}`));
    const big = tx("2026-05-11", 900_000, "tiệc");
    assert.deepEqual(findAnomalies([...usual, big], "2026-05-12").map((f) => f.id), [big.id]);
    assert.equal(findAnomalies([...usual.slice(0, 5), big], "2026-05-12").length, 0);
  });
  it("báo danh mục tăng gấp đôi so với trung bình các tháng trước", () => {
    const old = [tx("2026-03-05", 400_000), tx("2026-04-05", 600_000)];
    const now = [tx("2026-05-01", 600_000), tx("2026-05-02", 600_000)];
    const [spike] = findAnomalies([...old, ...now], "2026-05-12");
    assert.deepEqual(spike, { kind: "SPIKE", id: "an", categoryId: "an", spent: 1_200_000, average: 500_000 });
    assert.equal(findAnomalies([old[0], ...now], "2026-05-12").length, 0);
  });
});

describe("readCapturedItems", () => {
  it("bỏ phần tử sai, nhận JSON bọc markdown", () => {
    const text = '```json\n[{"amount":"45000","type":"EXPENSE","note":"Cà phê","category":"Ăn uống","date":"2026-01-31T08:30"},{"amount":-5,"type":"EXPENSE"},{"amount":1,"type":"X"}]\n```';
    assert.deepEqual(readCapturedItems(text), [{ amount: 45000, type: "EXPENSE", note: "Cà phê", category: "Ăn uống", date: "2026-01-31T08:30" }]);
    assert.deepEqual(readCapturedItems("xin lỗi"), []);
    assert.equal(readCapturedItems('{"amount":1000,"type":"INCOME","date":"hôm qua"}')[0].date, null);
  });
});
