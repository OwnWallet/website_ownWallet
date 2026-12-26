/**
 * Bộ lọc của /transactions nằm trong URL; trang sửa / thêm quay về đúng URL này.
 */
export const TX_LIST_PATH = "/transactions";
const STORAGE_KEY = "ownwallet_tx_list_url";

export type TxSort = "date-desc" | "date-asc" | "amount-desc" | "amount-asc";
export type TxView = "grouped" | "table";
export type TxTypeFilter = "ALL" | "EXPENSE" | "INCOME";

export interface TxListFilters {
  q: string;
  type: TxTypeFilter;
  cat: string;
  sort: TxSort;
  view: TxView;
  page: number;
}

const SORTS: TxSort[] = ["date-desc", "date-asc", "amount-desc", "amount-asc"];

export function readTxListFilters(params: { get(name: string): string | null }): TxListFilters {
  const type = params.get("type");
  const sort = params.get("sort") as TxSort | null;
  const page = Number(params.get("page"));
  const safeSort = sort && SORTS.includes(sort) ? sort : "date-desc";
  return {
    q: params.get("q") ?? "",
    type: type === "EXPENSE" || type === "INCOME" ? type : "ALL",
    cat: params.get("cat") || "ALL",
    sort: safeSort,
    // Sắp theo số tiền chỉ có nghĩa trên danh sách phẳng
    view: params.get("view") === "table" || safeSort.startsWith("amount") ? "table" : "grouped",
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
}

/** Ghi bộ lọc vào query, giữ nguyên month / year / wallet; giá trị mặc định thì bỏ khỏi URL. */
export function writeTxListFilters(current: string, f: TxListFilters): string {
  const params = new URLSearchParams(current);
  const set = (key: string, value: string, isDefault: boolean) => {
    if (isDefault) params.delete(key);
    else params.set(key, value);
  };
  set("q", f.q, f.q.trim() === "");
  set("type", f.type, f.type === "ALL");
  set("cat", f.cat, f.cat === "ALL");
  set("sort", f.sort, f.sort === "date-desc");
  set("view", f.view, f.view === "grouped");
  set("page", String(f.page), f.page <= 1);
  return params.toString();
}

export function rememberTxListUrl(url: string) {
  try {
    sessionStorage.setItem(STORAGE_KEY, url);
  } catch {
    // Trình duyệt chặn sessionStorage → quay về danh sách mặc định
  }
}

export function txListUrl(): string {
  try {
    const saved = sessionStorage.getItem(STORAGE_KEY);
    if (saved && (saved === TX_LIST_PATH || saved.startsWith(TX_LIST_PATH + "?"))) return saved;
  } catch {
    // như trên
  }
  return TX_LIST_PATH;
}
