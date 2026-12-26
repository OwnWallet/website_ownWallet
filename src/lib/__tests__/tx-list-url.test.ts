import test from "node:test";
import assert from "node:assert/strict";
import { readTxListFilters, writeTxListFilters } from "@/lib/tx-list-url";

test("bộ lọc giao dịch đi vòng qua URL không đổi, giữ month/year/wallet", () => {
  const f = { q: "cà phê", type: "EXPENSE", cat: "c1", sort: "amount-desc", view: "table", page: 3 } as const;
  const qs = writeTxListFilters("month=3&year=2026&wallet=w1", f);
  const p = new URLSearchParams(qs);
  assert.deepEqual(readTxListFilters(p), f);
  assert.equal(p.get("month"), "3");
  assert.equal(p.get("wallet"), "w1");
});

test("giá trị mặc định không nằm trong URL, tham số lạ rơi về mặc định", () => {
  const d = readTxListFilters(new URLSearchParams("type=x&sort=abc&page=-2"));
  assert.deepEqual(d, { q: "", type: "ALL", cat: "ALL", sort: "date-desc", view: "grouped", page: 1 });
  assert.equal(writeTxListFilters("month=3&q=cu&page=4", d), "month=3");
});

test("sắp theo số tiền luôn dùng danh sách phẳng", () => {
  assert.equal(readTxListFilters(new URLSearchParams("sort=amount-asc")).view, "table");
});
