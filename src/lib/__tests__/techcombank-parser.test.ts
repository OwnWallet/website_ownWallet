import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTechcombankPositionedItems, shortenBankName } from "../ai/localStatementParser";
import type { PdfPositionedItem } from "../ai/pdfTextExtractor";

describe("shortenBankName", () => {
  it("rút gọn tên ngân hàng đối tác", () => {
    assert.equal(shortenBankName("NGAN HANG TMCP TIEN PHONG"), "TPBank");
    assert.equal(shortenBankName("Ngân hàng TMCP Công Thương Việt Nam"), "VietinBank");
    assert.equal(shortenBankName("NH TMCP QUAN DOI (MB)"), "MB");
  });
});

// Sao kê Techcombank TỰ DỰNG (không phải dữ liệu thật): toạ độ theo đúng bố cục cột của mẫu sổ phụ.
function tcbItems(totalDebit = "2.520.000"): PdfPositionedItem[] {
  const p1 = (x: number, y: number, text: string): PdfPositionedItem => ({ page: 1, x, y, text });
  const p2 = (x: number, y: number, text: string): PdfPositionedItem => ({ page: 2, x, y, text });
  return [
    p1(200, 760, "SỔ PHỤ KIÊM PHIẾU BÁO NỢ / CÓ"),
    p1(30, 700, "Tên khách hàng/ Customer name:"),
    p1(200, 700, "NGUYEN VAN A"),
    p1(40, 620, "Ngày giao dịch (1)"),
    p1(220, 620, "Remitter Bank"),
    p1(480, 620, "Số bút toán"),
    p1(590, 620, "Nợ TKTT"),
    p1(690, 620, "Có TKTT"),
    p1(780, 620, "Số dư (2)"),
    p1(30, 600, "Số dư đầu kỳ/ Opening balance"),
    p1(780, 600, "1.000.000"),
    // Giao dịch 1 — tiền vào, Đối tác xuống 2 dòng
    p1(40, 560, "05/12/2026"),
    p1(120, 566, "CONG TY ABC"),
    p1(120, 554, "TNHH"),
    p1(220, 560, "NGAN HANG TMCP TIEN PHONG"),
    p1(320, 560, "Thanh toan luong T11"),
    p1(440, 560, "FT26339001\\BNK"),
    p1(700, 560, "15.000.000"),
    p1(790, 560, "16.000.000"),
    // Giao dịch 2 — chuyển cho chính mình sang VietinBank
    p1(40, 500, "06/12/2026"),
    p1(120, 500, "NGUYEN VAN A"),
    p1(220, 500, "NGAN HANG TMCP CONG THUONG VIET NAM"),
    p1(320, 500, "NGUYEN VAN A chuyen tien"),
    p1(440, 500, "FT26340002\\BNK"),
    p1(600, 500, "2.000.000"),
    p1(790, 500, "14.000.000"),
    // Giao dịch 3 — chi tiêu thường
    p1(40, 440, "07/12/2026"),
    p1(320, 440, "THANH TOAN CHATGPT PLUS"),
    p1(600, 440, "520.000"),
    p1(790, 440, "13.480.000"),
    p1(30, 380, "Cộng doanh số/ Total volume"),
    p1(600, 380, totalDebit),
    p1(700, 380, "15.000.000"),
    p1(30, 360, "Số dư cuối kỳ/ Ending balance"),
    p1(780, 360, "13.480.000"),
    // Trang phụ lục Sinh lời tự động — phải bị bỏ qua
    p2(30, 700, "Phụ lục / Appendix"),
    p2(30, 680, "GIAO DỊCH SINH LỜI TỰ ĐỘNG"),
    p2(40, 600, "08/12/2026"),
    p2(600, 600, "500.000"),
    p2(790, 600, "12.980.000"),
    p2(40, 30, "08/12/2026 10:00:00"),
  ];
}

describe("Parser sổ phụ Techcombank (dữ liệu tự dựng)", () => {
  const r = parseTechcombankPositionedItems(tcbItems(), ["Lương", "Ăn uống", "Hóa đơn", "Chuyển khoản"]);

  it("đọc đủ 3 giao dịch, bỏ trang phụ lục", () => {
    assert.ok(r);
    assert.equal(r!.transactions.length, 3);
    assert.equal(r!.ignoredAppendixCount, 1);
    assert.deepEqual(
      r!.transactions.map((t) => [t.type, t.amount]),
      [
        ["INCOME", 15000000],
        ["EXPENSE", 2000000],
        ["EXPENSE", 520000],
      ]
    );
  });
  it("ghi chú gồm Đối tác nhiều dòng + NH đối tác rút gọn, giữ Số bút toán", () => {
    const t = r!.transactions[0];
    assert.equal(t.note, "Thanh toan luong T11 (CONG TY ABC TNHH · TPBank)");
    assert.equal(t.counterparty, "CONG TY ABC TNHH");
    assert.equal(t.counterpartyBank, "TPBank");
    assert.equal(t.referenceNo, "FT26339001");
  });
  it("nhận ra chuyển khoản cho chính chủ sang ngân hàng khác", () => {
    const t = r!.transactions[1];
    assert.equal(t.isSelfTransfer, true);
    assert.equal(t.counterpartyBank, "VietinBank");
    assert.equal(t.note, "NGUYEN VAN A chuyen tien (VietinBank)");
    assert.notEqual(r!.transactions[2].isSelfTransfer, true);
  });
  it("đối chiếu Cộng doanh số: khớp", () => {
    assert.equal(r!.statementCheck?.isBalanced, true);
    assert.equal(r!.statementCheck?.statementDebit, 2520000);
    assert.equal(r!.statementCheck?.statementCredit, 15000000);
    assert.equal(r!.statementCheck?.openingBalance, 1000000);
    assert.equal(r!.statementCheck?.endingBalance, 13480000);
  });
  it("đối chiếu Cộng doanh số: lệch → báo không khớp", () => {
    const bad = parseTechcombankPositionedItems(tcbItems("3.000.000"), []);
    assert.equal(bad?.statementCheck?.isBalanced, false);
  });
});
