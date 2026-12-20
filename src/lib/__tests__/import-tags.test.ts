import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyDefaultTag, cleanTag } from "../import-tags";
import { collectRecentTags, suggestStatementTag } from "../constants";
import { parseExcelOrCsvLocally } from "../ai/localStatementParser";

describe("Tag khi nhập sao kê", () => {
  it("cleanTag bỏ #, ngoặc vuông, khoảng trắng thừa", () => {
    assert.equal(cleanTag("##[Cà phê]   sáng "), "Cà phê sáng");
  });
  it("tag mặc định: chỉ dòng trống hoặc tất cả", () => {
    const rows = [{ tag: "" }, { tag: "Ăn sáng" }, {}];
    assert.deepEqual(applyDefaultTag(rows, "#Du lịch Đà Lạt", "empty").map((r) => r.tag), ["Du lịch Đà Lạt", "Ăn sáng", "Du lịch Đà Lạt"]);
    assert.deepEqual(applyDefaultTag(rows, "Du lịch", "all").map((r) => r.tag), ["Du lịch", "Du lịch", "Du lịch"]);
    assert.equal(applyDefaultTag(rows, "  ", "all"), rows);
  });
  it("tag hay dùng: đếm không phân biệt hoa thường, nhiều trước", () => {
    const tags = collectRecentTags([
      "[Tag: Cà phê] sáng",
      "[Tag: cà phê] chiều",
      "[Tag: Grab] đi làm",
      "[TRANSFER] [Tag: Cà phê] x",
      null,
      "không có tag",
    ]);
    assert.equal(tags[0].toLowerCase(), "cà phê");
    assert.ok(tags.includes("Grab"));
    assert.equal(tags.length, 2);
  });
  it("gợi ý tag cho gói AI / phần mềm", () => {
    assert.equal(suggestStatementTag("THANH TOAN OPENAI *CHATGPT SUBSCR", "Hóa đơn"), "ChatGPT");
    assert.equal(suggestStatementTag("ANTHROPIC CLAUDE.AI SUBSCRIPTION", "Hóa đơn"), "Claude");
  });
  it("Excel/CSV: đọc cột Tag, dòng trống tag vẫn được gợi ý", () => {
    const csv = [
      "Ngày giao dịch,Mô tả,Số tiền,Tag",
      '05/11/2026,BACH HOA XANH,"-250.000",Đi chợ',
      '06/11/2026,THANH TOAN CHATGPT,"-520.000",',
    ].join("\n");
    const r = parseExcelOrCsvLocally(Buffer.from(csv, "utf8"), ["Ăn uống", "Hóa đơn"]);
    assert.ok(r);
    assert.equal(r!.transactions[0].tag, "Đi chợ");
    assert.equal(r!.transactions[1].tag, "ChatGPT");
  });
});
