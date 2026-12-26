// Cách đọc cột của bảng sao kê do người dùng chỉ định. Dùng chung client / server, không import thư viện đọc file.
import { z } from "zod";

const column = z.number().int().min(-1).max(200);
export const ColumnMappingSchema = z
  .object({ headerRow: z.number().int().min(0).max(14), date: column, description: column, amount: column, debit: column, credit: column })
  .refine((m) => m.date >= 0, "Chọn cột ngày")
  .refine((m) => m.amount >= 0 || (m.debit >= 0 && m.credit >= 0), "Chọn cột số tiền, hoặc cả hai cột tiền ra và tiền vào");
export type ColumnMapping = z.infer<typeof ColumnMappingSchema>;

export interface TablePreview {
  rows: string[][];
  /** Cách đọc đang dùng hoặc đoán được, để điền sẵn */
  mapping: ColumnMapping;
}

export const PREVIEW_ROWS = 15;

/** Nhận lại cùng một mẫu file ở lần sau: nội dung dòng tiêu đề, bỏ khoảng trắng thừa và chữ hoa */
export function headerSignature(row: readonly unknown[]): string {
  const cells = row.map((c) => String(c ?? "").normalize("NFC").trim().toLowerCase().replace(/\s+/g, " "));
  while (cells.length > 0 && !cells[cells.length - 1]) cells.pop();
  return cells.filter(Boolean).length < 2 ? "" : cells.join("|").slice(0, 500);
}
