"use client";

import { useState } from "react";
import { DEPENDENT_DEDUCTION, SELF_DEDUCTION, grossToNet, netToGross, type Region } from "@/lib/salary";
import { formatCurrency } from "@/lib/utils";
import { MoneyField, NumberField, Result, SelectField, ToolCard } from "./parts";

export function SalaryTool({ year }: { year: number }) {
  const [direction, setDirection] = useState<"GROSS" | "NET">("GROSS");
  const [amount, setAmount] = useState(30_000_000);
  const [dependents, setDependents] = useState(0);
  const [region, setRegion] = useState<"1" | "2" | "3" | "4">("1");
  const options = { dependents: Math.round(dependents), region: Number(region) as Region, year };
  const s = direction === "GROSS" ? grossToNet(amount, options) : netToGross(amount, options);
  return (
    <ToolCard inputs={<>
      <SelectField label="Tính từ" value={direction} onChange={setDirection} options={[{ value: "GROSS", label: "Lương gross ra net" }, { value: "NET", label: "Lương net ra gross" }]} />
      <MoneyField label={direction === "GROSS" ? "Lương gross mỗi tháng" : "Lương net mỗi tháng"} value={amount} onChange={setAmount} />
      <NumberField label="Số người phụ thuộc" value={dependents} onChange={setDependents} max={20} step={1} />
      <SelectField label="Vùng lương tối thiểu" value={region} onChange={setRegion} options={[{ value: "1", label: "Vùng I" }, { value: "2", label: "Vùng II" }, { value: "3", label: "Vùng III" }, { value: "4", label: "Vùng IV" }]} />
    </>}>
      <dl>
        <Result label={direction === "GROSS" ? "Thực nhận (net)" : "Lương gross"} value={formatCurrency(direction === "GROSS" ? s.net : s.gross)} strong />
        <Result label={direction === "GROSS" ? "Lương gross" : "Thực nhận (net)"} value={formatCurrency(direction === "GROSS" ? s.gross : s.net)} />
        <Result label="BHXH 8%" value={`−${formatCurrency(s.social)}`} />
        <Result label="BHYT 1,5%" value={`−${formatCurrency(s.health)}`} />
        <Result label="BHTN 1%" value={`−${formatCurrency(s.unemployment)}`} />
        <Result label="Giảm trừ gia cảnh" value={formatCurrency(SELF_DEDUCTION + options.dependents * DEPENDENT_DEDUCTION)} />
        <Result label="Thu nhập tính thuế" value={formatCurrency(s.taxable)} />
        <Result label="Thuế thu nhập cá nhân" value={`−${formatCurrency(s.tax)}`} />
      </dl>
      <p className="text-sm text-muted-foreground">
        Tính theo biểu thuế 5 bậc, lương cơ sở 2.530.000 ₫ từ 1/7/2026 và lương tối thiểu vùng năm {Math.min(Math.max(year, 2026), 2027)}. Giả định đóng bảo hiểm trên toàn bộ lương gross.
      </p>
    </ToolCard>
  );
}
