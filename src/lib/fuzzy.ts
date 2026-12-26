/** Bỏ dấu tiếng Việt để tìm "ngan sach" ra "Ngân sách" */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/đ/g, "d").trim();
}

/** Mọi từ trong câu tìm đều phải xuất hiện */
export function matchesQuery(text: string, query: string): boolean {
  const hay = foldText(text);
  return foldText(query).split(/\s+/).every((word) => hay.includes(word));
}
