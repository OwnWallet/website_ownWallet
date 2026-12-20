/**
 * Tag chi tiết khi Nhập sao kê — logic thuần dùng chung cho client và test.
 */

/** Làm sạch tag người dùng nhập: bỏ "#", ngoặc vuông, khoảng trắng thừa; tối đa 60 ký tự */
export function cleanTag(raw: string): string {
  return raw.replace(/^#+/, "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
}

export type DefaultTagMode = "empty" | "all";

/** Gán Tag mặc định cho kết quả vừa phân tích: chỉ dòng chưa có tag, hoặc tất cả các dòng. */
export function applyDefaultTag<T extends { tag?: string }>(rows: T[], rawTag: string, mode: DefaultTagMode): T[] {
  const tag = cleanTag(rawTag);
  if (!tag) return rows;
  return rows.map((r) => (mode === "all" || !(r.tag ?? "").trim() ? { ...r, tag } : r));
}
