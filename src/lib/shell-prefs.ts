// Tùy chọn bố cục (thanh bên, độ rộng nội dung). Lưu bằng cookie để server render đúng ngay lần đầu.
export type LayoutWidth = "adaptive" | "full" | "standard";

export const MIN_SIDEBAR_WIDTH = 210;
export const MAX_SIDEBAR_WIDTH = 400;
export const DEFAULT_SIDEBAR_WIDTH = 260;

export interface ShellPrefs {
  isCollapsed: boolean;
  layoutWidth: LayoutWidth;
  sidebarWidth: number;
  /** false khi chưa có cookie nào → trình duyệt chuyển lựa chọn cũ từ localStorage sang */
  hasCookie: boolean;
}

const KEYS = {
  collapsed: "ownwallet_sidebar_collapsed",
  layoutWidth: "ownwallet_layout_width",
  sidebarWidth: "ownwallet_sidebar_width",
} as const;

export function parseShellPrefs(read: (name: string) => string | null | undefined): ShellPrefs {
  const collapsed = read(KEYS.collapsed);
  const layout = read(KEYS.layoutWidth);
  const rawWidth = read(KEYS.sidebarWidth);
  const width = Number.parseInt(rawWidth ?? "", 10);
  return {
    isCollapsed: collapsed === "true",
    layoutWidth: layout === "full" || layout === "standard" ? layout : "adaptive",
    sidebarWidth: width >= MIN_SIDEBAR_WIDTH && width <= MAX_SIDEBAR_WIDTH ? width : DEFAULT_SIDEBAR_WIDTH,
    hasCookie: Boolean(collapsed || layout || rawWidth),
  };
}

export function saveShellPref(key: keyof typeof KEYS, value: string) {
  document.cookie = `${KEYS[key]}=${encodeURIComponent(value)}; path=/; max-age=31536000; SameSite=Lax`;
}

/** Lựa chọn lưu ở localStorage bởi phiên bản trước; null nếu không có */
export function readLegacyShellPrefs(): ShellPrefs | null {
  try {
    const prefs = parseShellPrefs((name) => localStorage.getItem(name) ?? localStorage.getItem(name.slice(1)));
    return prefs.hasCookie ? prefs : null;
  } catch {
    return null;
  }
}
