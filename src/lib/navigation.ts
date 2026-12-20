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
  CalendarClock,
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
    ],
  },
  {
    title: "Dòng tiền & Ngân sách",
    items: [
      { href: "/transactions", label: "Sổ giao dịch", icon: ArrowLeftRight },
      { href: "/income", label: "Dòng tiền định kỳ", icon: Banknote },
      { href: "/subscriptions", label: "Chi phí & Gói đăng ký", icon: CalendarClock },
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

/** Tên trang theo đường dẫn — dùng cho H1 và metadata.title */
export function pageTitle(href: string): string {
  return NAV_ITEMS.find((i) => i.href === href)?.label ?? "OwnWallet";
}
