/**
 * Khóa sessionStorage của trang Import, gắn theo người dùng.
 * sessionStorage sống theo tab, không theo tài khoản: đăng xuất rồi đăng nhập tài khoản khác trong cùng tab
 * sẽ đọc được sao kê của tài khoản trước nếu dùng khóa chung.
 */
const PREFIXES = { review: "ownwallet_ai_import_review_", defaultTag: "ownwallet_import_default_tag_" } as const;

export type ImportStorageKind = keyof typeof PREFIXES;

export function importStorageKey(kind: ImportStorageKind, userId: string): string {
  return `${PREFIXES[kind]}v2:${userId}`;
}

export function readImportStorage(kind: ImportStorageKind, userId: string): unknown {
  try {
    return JSON.parse(sessionStorage.getItem(importStorageKey(kind, userId)) ?? "null");
  } catch {
    return null;
  }
}

/** value = null → xóa */
export function writeImportStorage(kind: ImportStorageKind, userId: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(importStorageKey(kind, userId));
    else sessionStorage.setItem(importStorageKey(kind, userId), JSON.stringify(value));
  } catch {
    // Hết quota hoặc trình duyệt chặn storage: chỉ mất khả năng khôi phục sau khi tải lại trang
  }
}

/** Xóa dữ liệu import của tài khoản khác (và khóa cũ không gắn người dùng) còn sót trong tab */
export function purgeOtherUsersImportStorage(userId: string) {
  try {
    const keep = new Set([importStorageKey("review", userId), importStorageKey("defaultTag", userId)]);
    for (const key of Object.keys(sessionStorage)) {
      if (Object.values(PREFIXES).some((p) => key.startsWith(p)) && !keep.has(key)) sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage error
  }
}
