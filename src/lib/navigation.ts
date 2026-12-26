// Một nguồn tên gọi duy nhất cho mỗi trang: menu, tiêu đề trang (H1) và tiêu đề tab trình duyệt.
// (Không đặt trong file "use client" để trang server cũng dùng được.)
import {
  LayoutDashboard,
  ArrowLeftRight,
  BarChart3,
  Wallet,
  TrendingUp,
  Banknote,
  HandCoins,
  Target,
  Settings,
  FileUp,
  Landmark,
  Calculator,
  Inbox,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Chung",
    items: [
      { href: "/dashboard", label: "Tổng quan", icon: LayoutDashboard },
      { href: "/reports", label: "Báo cáo & Phân tích", icon: BarChart3 },
      { href: "/tools", label: "Công cụ tính", icon: Calculator },
      { href: "/assistant", label: "Trợ lý", icon: MessageCircle },
    ],
  },
  {
    title: "Dòng tiền & Ngân sách",
    items: [
      { href: "/transactions", label: "Sổ giao dịch", icon: ArrowLeftRight },
      { href: "/inbox", label: "Hộp thư chờ duyệt", icon: Inbox },
      { href: "/income", label: "Dòng tiền", icon: Banknote },
      { href: "/budget", label: "Ngân sách", icon: Wallet },
      { href: "/import", label: "Nhập sao kê", icon: FileUp },
    ],
  },
  {
    title: "Tài sản & Công nợ",
    items: [
      { href: "/wallets", label: "Ví & Tài khoản", icon: Landmark },
      { href: "/investments", label: "Đầu tư", icon: TrendingUp },
      { href: "/debts", label: "Sổ nợ", icon: HandCoins },
      { href: "/goals", label: "Mục tiêu & Tiết kiệm", icon: Target },
    ],
  },
  {
    title: "Hệ thống",
    items: [{ href: "/settings", label: "Cài đặt", icon: Settings }],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

/** Bộ lọc kỳ / ví dùng chung giữa các trang; tham số khác (VD ?tab=) chỉ có nghĩa ở trang của nó */
const SHARED_FILTERS = ["month", "year", "wallet"];

/** Đường dẫn menu, giữ lại bộ lọc dùng chung đang có trên URL */
export function withSharedFilters(href: string, params: { get(name: string): string | null } | null): string {
  const [path, query = ""] = href.split("?");
  const next = new URLSearchParams(query);
  for (const key of SHARED_FILTERS) {
    const value = params?.get(key);
    if (value) next.set(key, value);
  }
  const qs = next.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Các trang thực sự áp dụng bộ lọc ví / thời gian ở thanh bên */
export function usesSharedFilters(pathname: string): boolean {
  return ["/dashboard", "/transactions", "/budget", "/reports"].includes(pathname);
}

/** Tên trang theo đường dẫn — dùng cho H1 và metadata.title */
export function pageTitle(href: string): string {
  return NAV_ITEMS.find((i) => i.href === href)?.label ?? "OwnWallet";
}
