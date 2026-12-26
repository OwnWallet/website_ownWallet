import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { headerSignature } from "../ai/column-mapping";
import { parseExcelOrCsvLocally, parseVietnameseDateToIso, previewSpreadsheet } from "../ai/localStatementParser";

const csv = Buffer.from(["Ngân hàng ABC,,,", "Khi nào,Việc gì,Ra,Vào", "05/11/26,An trua,65000,", "06/11/2026 08:30,Luong,,15000000"].join("\n"));

describe("tự chỉ cột", () => {
  it("file lạ: bộ đọc tự động chịu thua, đọc đúng khi có cột", () => {
    assert.equal(parseExcelOrCsvLocally(csv, []), null);
    const preview = previewSpreadsheet(csv)!;
    assert.equal(preview.mapping.headerRow, 1);
    const res = parseExcelOrCsvLocally(csv, [], { headerRow: 1, date: 0, description: 1, amount: -1, debit: 2, credit: 3 })!;
    assert.deepEqual(res.transactions.map((t) => [t.amount, t.type, t.note, t.recordedAt.slice(0, 16)]), [
      [65000, "EXPENSE", "An trua", "2026-11-05T00:00"],
      [15000000, "INCOME", "Luong", "2026-11-06T08:30"],
    ]);
  });
  it("chữ ký bỏ qua hoa thường và ô trống cuối", () => {
    assert.equal(headerSignature(["Ngày ", "Số  tiền", ""]), headerSignature(["ngày", "SỐ TIỀN"]));
    assert.equal(headerSignature(["Chỉ một ô", ""]), "");
  });
  it("năm hai chữ số", () => assert.equal(parseVietnameseDateToIso("1/2/26"), "2026-02-01T00:00:00+07:00"));
});
