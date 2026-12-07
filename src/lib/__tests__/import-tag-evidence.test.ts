import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConfirmImportSchema, ParsedTransactionSchema } from "../../schemas/ai-import";
import { formatTransactionNote, parseTransactionNote, suggestStatementTag } from "../constants";
import { isTransfer } from "../finance";

const baseRow = {
  amount: 50000,
  type: "EXPENSE" as const,
  categoryName: "Ăn uống",
  note: "Highlands Coffee",
  recordedAt: "2026-12-01T08:00:00+07:00",
};

describe("Import sao kê: Tag chi tiết", () => {
  it("ParsedTransactionSchema chuẩn hóa tag (mặc định rỗng, cắt 60 ký tự, chấp nhận null từ AI)", () => {
    assert.equal(ParsedTransactionSchema.parse(baseRow).tag, "");
    assert.equal(ParsedTransactionSchema.parse({ ...baseRow, tag: "  Cà phê " }).tag, "Cà phê");
    assert.equal(ParsedTransactionSchema.parse({ ...baseRow, tag: "x".repeat(100) }).tag.length, 60);
    assert.equal(ParsedTransactionSchema.parse({ ...baseRow, tag: null }).tag, "");
  });

  it("ConfirmImportSchema nhận tag và từ chối tag quá dài", () => {
    const ok = ConfirmImportSchema.parse({ transactions: [{ ...baseRow, tag: " Grab " }] });
    assert.equal(ok.transactions[0].tag, "Grab");
    assert.equal(ConfirmImportSchema.parse({ transactions: [baseRow] }).transactions[0].tag, "");
    assert.equal(ConfirmImportSchema.safeParse({ transactions: [{ ...baseRow, tag: "x".repeat(61) }] }).success, false);
  });

  it("formatTransactionNote giữ [TRANSFER] đứng đầu khi có tag và parse lại được", () => {
    const note = formatTransactionNote({ tag: "Trả thẻ", description: "[TRANSFER] Thanh toan the Visa" });
    assert.equal(note, "[TRANSFER] [Tag: Trả thẻ] Thanh toan the Visa");
    assert.ok(isTransfer({ note }));
    const parsed = parseTransactionNote(note);
    assert.equal(parsed.tag, "Trả thẻ");

    const normal = formatTransactionNote({ tag: "Cà phê", description: "Highlands Coffee" });
    assert.equal(normal, "[Tag: Cà phê] Highlands Coffee");
    assert.equal(parseTransactionNote(normal).tag, "Cà phê");
    assert.equal(parseTransactionNote(normal).description, "Highlands Coffee");
  });

  it("suggestStatementTag gợi ý tag từ nội dung sao kê ngân hàng (không cần AI)", () => {
    assert.equal(suggestStatementTag("GRAB*CAR HCM 123456", "Di chuyển"), "Grab");
    assert.equal(suggestStatementTag("Thanh toan GrabFood don 8899", "Ăn uống"), "Giao đồ ăn");
    assert.equal(suggestStatementTag("XANH SM thanh toan chuyen di", null), "Xanh SM");
    assert.equal(suggestStatementTag("SHOPEE PAY nap vi", "Mua sắm"), "Shopee");
    assert.equal(suggestStatementTag("HIGHLANDS COFFEE Q1", "Ăn uống"), "Cà phê");
    assert.equal(suggestStatementTag("Mua cà phê sáng", "Ăn uống"), "Cà phê");
    assert.equal(suggestStatementTag("PETROLIMEX CH 12 do xang", "Di chuyển"), "Đổ xăng");
    assert.equal(suggestStatementTag("Thanh toan tien dien EVN thang 11", "Hóa đơn"), "Tiền điện");
    // Tag của danh mục xuất hiện nguyên văn
    assert.equal(suggestStatementTag("Mua bánh mì ăn sáng", "Ăn uống"), "Bánh mì");
    // Tag tường minh trong ghi chú
    assert.equal(suggestStatementTag("[Tag: Quà sinh nhật] mua hoa", "Mua sắm"), "Quà sinh nhật");
    // Mã tham chiếu trong ngoặc vuông không bị coi là tag; không có gợi ý thì rỗng
    assert.equal(suggestStatementTag("[FT2612345] CK den NGUYEN VAN A", "Chi tiêu khác"), "");
    assert.equal(suggestStatementTag("", "Ăn uống"), "");
    // Tag quá ngắn ("Be") không khớp nhầm chữ "be" trong nội dung
    assert.equal(suggestStatementTag("chuyen tien cho be Na", "Di chuyển"), "");
  });
});

describe("Import sao kê: Ảnh hóa đơn (evidenceUrl)", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  const parse = (evidenceUrl: unknown) =>
    ConfirmImportSchema.safeParse({ transactions: [{ ...baseRow, evidenceUrl }] });

  it("chấp nhận ảnh raster data URL và giá trị rỗng", () => {
    assert.equal(parse(png).success, true);
    assert.equal(parse("data:image/webp;base64,UklGRg==").success, true);
    assert.equal(parse("data:image/jpeg;base64,/9j/4AAQ").success, true);
    assert.equal(parse(null).success, true);
    assert.equal(parse(undefined).success, true);
  });

  it("từ chối SVG, URL ngoài, đường dẫn /api/uploads và chuỗi sai định dạng", () => {
    assert.equal(parse("data:image/svg+xml;base64,PHN2Zz4=").success, false);
    assert.equal(parse("https://evil.example.com/a.png").success, false);
    assert.equal(parse("/api/uploads/someone-else.png").success, false);
    assert.equal(parse("javascript:alert(1)").success, false);
    assert.equal(parse("data:image/png;base64,<script>").success, false);
    assert.equal(parse("").success, false);
  });

  it("từ chối ảnh vượt giới hạn dung lượng", () => {
    const huge = "data:image/png;base64," + "A".repeat(1_500_001);
    assert.equal(parse(huge).success, false);
  });
});
