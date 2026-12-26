import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { balancesByPerson, offsetDebts, type OpenDebt } from "../counterparty";
import { planPayoff } from "../debt-plan";
import { splitGroup } from "../group-split";
import { sumMoney } from "../money";
import { crc16, guessBankBin, qrMemo, vietQrPayload } from "../vietqr";

describe("VietQR", () => {
  it("CRC đúng giá trị kiểm tra của chuẩn CRC-16/CCITT-FALSE", () => assert.equal(crc16("123456789"), "29B1"));
  it("chuỗi mã đúng cấu trúc EMVCo", () => {
    const p = vietQrPayload({ bin: "970436", account: "0123 456 789", amount: 150000, memo: "Trả nợ: Đức" })!;
    assert.ok(p.startsWith("00020101021238540010A00000072701240006970436011001234567890208QRIBFTTA53037045406150000"));
    assert.ok(p.includes("5802VN62140810Tra no Duc6304"));
    assert.equal(crc16(p.slice(0, -4)), p.slice(-4));
  });
  it("từ chối số tài khoản hoặc ngân hàng sai", () => {
    assert.equal(vietQrPayload({ bin: "", account: "0123456789", amount: 1 }), null);
    assert.equal(vietQrPayload({ bin: "970436", account: "12", amount: 1 }), null);
  });
  it("đoán ngân hàng từ tên ví", () => {
    assert.equal(guessBankBin("TPBank - TK 2"), "970423");
    assert.equal(guessBankBin("MB Bank"), "970422");
    assert.equal(guessBankBin("MBBank"), "970422");
    assert.equal(guessBankBin("Ví lương"), "");
    assert.equal(qrMemo("a".repeat(40)).length, 25);
  });
});

describe("planPayoff", () => {
  const debts = [
    { id: "a", person: "A", balance: 1000, annualRate: 0, minimum: 0 },
    { id: "b", person: "B", balance: 5000, annualRate: 24, minimum: 0 },
  ];
  it("snowball trả khoản nhỏ trước, avalanche ít lãi hơn", () => {
    const snow = planPayoff(debts, 1000, "SNOWBALL")!;
    const aval = planPayoff(debts, 1000, "AVALANCHE")!;
    assert.deepEqual(snow.payoffs.map((p) => p.id), ["a", "b"]);
    assert.deepEqual(aval.payoffs.map((p) => p.id), ["b", "a"]);
    assert.ok(aval.totalInterest < snow.totalInterest);
  });
  it("không lãi thì số tháng là phép chia", () => {
    assert.deepEqual(planPayoff([debts[0]], 300, "SNOWBALL"), { months: 4, totalInterest: 0, payoffs: [{ id: "a", person: "A", month: 4 }] });
  });
  it("trả không nổi lãi hoặc dưới mức tối thiểu thì không có kế hoạch", () => {
    assert.equal(planPayoff([debts[1]], 50, "AVALANCHE"), null);
    assert.equal(planPayoff([{ ...debts[1], minimum: 500 }], 400, "AVALANCHE"), null);
  });
});

describe("đối tác", () => {
  const d = (id: string, person: string, direction: "OWE" | "OWED", amount: number, paidAmount = 0): OpenDebt => ({ id, person, direction, amount, paidAmount });
  const list = [d("1", "Lan", "OWE", 300), d("2", "lan ", "OWED", 500, 100), d("3", "Lan", "OWED", 200), d("4", "Bình", "OWE", 50)];
  it("gom theo người, không phân biệt hoa thường", () => {
    assert.deepEqual(balancesByPerson(list).map((b) => [b.person, b.owe, b.owed, b.net]), [["Lan", 300, 600, 300], ["Bình", 50, 0, -50]]);
  });
  it("cấn trừ bằng phần nhỏ hơn, hai chiều giảm như nhau", () => {
    const lan = list.slice(0, 3);
    assert.deepEqual(offsetDebts(lan), { amount: 300, parts: [{ id: "1", amount: 300 }, { id: "2", amount: 300 }] });
    assert.deepEqual(offsetDebts([list[3]]), { amount: 0, parts: [] });
  });
});

describe("splitGroup", () => {
  it("chia đều, phần lẻ vẫn khớp tổng, chuyển khoản đưa mọi người về 0", () => {
    const people = [{ name: "Tôi", paid: 100000, weight: 1 }, { name: "B", paid: 0, weight: 1 }, { name: "C", paid: 0, weight: 1 }];
    const s = splitGroup(people);
    assert.equal(sumMoney(s.shares), 100000);
    assert.deepEqual(s.transfers.map((t) => t.to), [0, 0]);
    people.forEach((p, i) => {
      const out = sumMoney(s.transfers.filter((t) => t.from === i).map((t) => t.amount));
      const inn = sumMoney(s.transfers.filter((t) => t.to === i).map((t) => t.amount));
      assert.equal(sumMoney([p.paid, out, -inn]), s.shares[i]);
    });
  });
  it("chia theo tỷ lệ với nhiều người trả", () => {
    const s = splitGroup([{ name: "Tôi", paid: 0, weight: 2 }, { name: "B", paid: 300, weight: 1 }, { name: "C", paid: 100, weight: 1 }]);
    assert.deepEqual(s.shares, [200, 100, 100]);
    assert.deepEqual(s.transfers, [{ from: 0, to: 1, amount: 200 }]);
  });
});
