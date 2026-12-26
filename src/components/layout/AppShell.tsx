"use client";

import { useState, useEffect } from "react";
import { Sidebar } from "./sidebar";
import { PageWrapper } from "./PageWrapper";
import {
  Menu,
  Settings,
  LogOut,
  ChevronDown,
  Plus,
  PanelLeftClose,
  PanelLeft,
  FileUp,
  Landmark,
  SlidersHorizontal,
  Check,
  Eye,
  EyeOff,
  Search,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { CommandPalette } from "./CommandPalette";
import { NotificationBell } from "./NotificationBell";
import { OfflineSync } from "./OfflineSync";
import { PrivacyMask } from "./PrivacyMask";
import { QuickAddDialog } from "./QuickAddDialog";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { PRIVACY_COOKIE } from "@/lib/privacy";
import { shiftMonthQuery } from "@/lib/month-nav";
import { ActiveWalletChip } from "./ActiveWalletChip";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { logout } from "@/actions/auth";
import { usesSharedFilters } from "@/lib/navigation";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  readLegacyShellPrefs,
  saveShellPref,
  type LayoutWidth,
  type ShellPrefs,
} from "@/lib/shell-prefs";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const LAYOUT_OPTIONS: { value: LayoutWidth; label: string }[] = [
  { value: "adaptive", label: "Tự động (khuyên dùng)" },
  { value: "full", label: "Toàn màn hình" },
  { value: "standard", label: "Cân đối (1400px)" },
];

interface Props {
  email: string;
  initials: string;
  wallets?: any[];
  /** Số đếm cần chú ý theo đường dẫn menu (VD gói đăng ký sắp đến hạn) */
  navBadges?: Record<string, number>;
  initialPrefs: ShellPrefs;
  initialPrivacy?: boolean;
  children: React.ReactNode;
}

export function AppShell({ email, initials, wallets = [], navBadges, initialPrefs, initialPrivacy = false, children }: Props) {
  const router = useRouter();
  const [overlay, setOverlay] = useState<"palette" | "quick-add" | "shortcuts" | null>(null);
  const [privacy, setPrivacy] = useState(initialPrivacy);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(initialPrefs.isCollapsed);
  const [layoutWidth, setLayoutWidth] = useState<LayoutWidth>(initialPrefs.layoutWidth);
  const [sidebarWidth, setSidebarWidth] = useState(initialPrefs.sidebarWidth);
  const [isResizing, setIsResizing] = useState(false);
  const pathname = usePathname();
  const sidebarDesktopWidth = isCollapsed ? "72px" : `${sidebarWidth}px`;

  // Mirror the sidebar width onto :root so portaled overlays (BulkActionBar...) rendered in
  // document.body can still centre themselves within the main content column.
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-desktop-width", sidebarDesktopWidth);
  }, [sidebarDesktopWidth]);

  // Lần đầu sau khi đổi từ localStorage sang cookie: chuyển lựa chọn cũ của người dùng
  useEffect(() => {
    if (initialPrefs.hasCookie) return;
    const legacy = readLegacyShellPrefs();
    if (!legacy) return;
    saveShellPref("collapsed", String(legacy.isCollapsed));
    saveShellPref("layoutWidth", legacy.layoutWidth);
    saveShellPref("sidebarWidth", String(legacy.sidebarWidth));
    const timer = setTimeout(() => {
      setIsCollapsed(legacy.isCollapsed);
      setLayoutWidth(legacy.layoutWidth);
      setSidebarWidth(legacy.sidebarWidth);
    }, 0);
    return () => clearTimeout(timer);
  }, [initialPrefs.hasCookie]);

  function toggleCollapse() {
    setIsCollapsed((prev) => {
      saveShellPref("collapsed", String(!prev));
      return !prev;
    });
  }

  function handleWidthChange(newWidth: number) {
    const clamped = Math.min(Math.max(newWidth, MIN_SIDEBAR_WIDTH), MAX_SIDEBAR_WIDTH);
    setSidebarWidth(clamped);
  }

  function resetSidebarWidth() {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    saveShellPref("sidebarWidth", String(DEFAULT_SIDEBAR_WIDTH));
  }

  function changeLayoutWidth(width: LayoutWidth) {
    setLayoutWidth(width);
    saveShellPref("layoutWidth", width);
  }

  function togglePrivacy() {
    document.cookie = `${PRIVACY_COOKIE}=${privacy ? "" : "1"}; path=/; max-age=${privacy ? 0 : 31536000}; samesite=lax`;
    setPrivacy(!privacy);
    setOverlay(null);
  }

  // Phím tắt toàn cục; bỏ qua khi đang gõ chữ hoặc đang mở hộp thoại
  useEffect(() => {
    function handleShortcut(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOverlay((o) => (o === "palette" ? null : "palette"));
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (document.querySelector("[role=dialog], [role=alertdialog]")) return;
      if (e.key === "/") {
        e.preventDefault();
        setOverlay("palette");
      } else if (e.key === "?") {
        setOverlay("shortcuts");
      } else if (e.key === "P" && e.shiftKey) {
        togglePrivacy();
      } else if (e.key.toLowerCase() === "n" && !e.shiftKey) {
        e.preventDefault();
        setOverlay("quick-add");
      } else if ((e.key === "[" || e.key === "]") && usesSharedFilters(pathname)) {
        router.push(`${pathname}?${shiftMonthQuery(window.location.search, e.key === "[" ? -1 : 1)}`);
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  });

  // Keyboard shortcut Ctrl+B or Cmd+B to toggle sidebar
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleCollapse();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Lock body scroll when mobile sidebar is open
  useEffect(() => {
    if (mobileSidebarOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileSidebarOpen]);

  return (
    <div
      className="min-h-screen bg-[var(--bg-page)] text-foreground flex flex-col"
      data-privacy-shell={privacy ? "on" : undefined}
      style={{
        ["--sidebar-desktop-width" as any]: sidebarDesktopWidth,
      }}
    >
      {/* Responsive Collapsible Sidebar */}
      <Sidebar
        isOpen={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
        isCollapsed={isCollapsed}
        wallets={wallets}
        navBadges={navBadges}
        sidebarWidth={sidebarWidth}
        onWidthChange={handleWidthChange}
        onResetWidth={resetSidebarWidth}
        isResizing={isResizing}
        setIsResizing={setIsResizing}
      />

      {/* Main Area Offset on Desktop (dynamically tracks sidebar width) */}
      <div
        className={cn(
          "min-h-screen min-w-0 flex flex-col sidebar-desktop-offset",
          isResizing ? "transition-none select-none" : "transition-all duration-300 ease-in-out"
        )}
      >
        {/* Sticky Top Header */}
        <header
          className={cn(
            "h-16 sticky top-0 z-30 bg-card/90 backdrop-blur-md border-b border-border flex items-center justify-between gap-2 shadow-2xs transition-all duration-300",
            layoutWidth === "full"
              ? "px-3 sm:px-6 lg:px-8 xl:px-10"
              : isCollapsed
              ? "px-3 sm:px-8 lg:px-10 xl:px-12"
              : "px-3 sm:px-6 lg:px-8 xl:px-10"
          )}
        >
          {/* Left: Mobile hamburger & Desktop collapse toggle */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {/* Mobile menu button */}
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="p-2.5 min-h-10 min-w-10 rounded-xl border border-border bg-card text-slate-700 hover:text-foreground hover:bg-muted lg:hidden transition-colors cursor-pointer flex items-center justify-center shrink-0"
              aria-label="Mở menu điều hướng"
              aria-controls="app-sidebar"
              aria-expanded={mobileSidebarOpen}
            >
              <Menu size={18} />
            </button>

            {/* Desktop Collapse / Expand Toggle Button */}
            <button
              type="button"
              onClick={toggleCollapse}
              title={
                isCollapsed
                  ? "Mở rộng thanh bên (Ctrl+B)"
                  : "Thu gọn thanh bên (Ctrl+B)"
              }
              className={cn(
                "hidden lg:flex items-center justify-center p-2 rounded-xl border transition-all cursor-pointer shadow-2xs",
                isCollapsed
                  ? "border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-100/80"
                  : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-muted/80"
              )}
              aria-label={isCollapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
              aria-expanded={!isCollapsed}
            >
              {isCollapsed ? (
                <PanelLeft size={16} className="text-orange-600" />
              ) : (
                <PanelLeftClose size={16} />
              )}
            </button>

            {/* Chỉ hiện ở trang thực sự lọc theo ví */}
            {usesSharedFilters(pathname) && <ActiveWalletChip wallets={wallets} />}
          </div>

          {/* Right: Quick actions & User Dropdown Menu */}
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setOverlay("palette")}
              aria-label="Tìm kiếm"
              title="Tìm kiếm (Ctrl+K)"
              className="p-2 rounded-xl border border-border bg-card hover:bg-muted/70 text-slate-700 cursor-pointer"
            >
              <Search size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={togglePrivacy}
              aria-pressed={privacy}
              aria-label="Ẩn số tiền"
              title={privacy ? "Hiện số tiền (Shift+P)" : "Ẩn số tiền (Shift+P)"}
              className="p-2 rounded-xl border border-border bg-card hover:bg-muted/70 text-slate-700 cursor-pointer"
            >
              {privacy ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            </button>
            <NotificationBell />

            {/* Quick Add Transaction Button */}
            <button
              type="button"
              onClick={() => setOverlay("quick-add")}
              title="Thêm giao dịch (N)"
              className="cursor-pointer hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-xs hover:shadow-sm transition-all active:scale-95"
            >
              <Plus size={14} />
              <span>Giao dịch mới</span>
            </button>

            {/* Quick Import Button */}
            <Link
              href="/import"
              className="hidden sm:inline-flex items-center justify-center gap-1.5 p-2 lg:px-3 lg:py-1.5 rounded-xl border border-border bg-card hover:bg-muted/70 text-slate-700 hover:text-foreground text-xs font-semibold shadow-2xs transition-all"
              title="Nhập sao kê"
              aria-label="Nhập sao kê"
            >
              <FileUp size={15} className="text-orange-600" />
              <span className="hidden lg:inline">Nhập sao kê</span>
            </Link>

            {/* User Dropdown Menu */}
            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-2.5 py-1 px-2.5 rounded-full border border-border bg-card hover:bg-slate-50 transition-all cursor-pointer shadow-xs outline-none">
                <Avatar className="w-7 h-7 text-[11px] font-bold bg-gradient-to-br from-orange-500 to-amber-600 text-white">
                  <AvatarFallback className="bg-transparent text-white font-bold">
                    {initials || "AD"}
                  </AvatarFallback>
                </Avatar>
                <span className="text-xs font-semibold text-slate-700 max-w-[140px] truncate hidden md:inline">
                  {email}
                </span>
                <ChevronDown size={14} className="text-muted-foreground hidden sm:inline" />
              </DropdownMenuTrigger>

              <DropdownMenuContent align="end" className="w-56 p-1.5 shadow-lg border-border bg-card">
                <DropdownMenuLabel className="font-normal px-2 py-1.5">
                  <div className="flex flex-col space-y-0.5">
                    <p className="text-xs font-bold text-foreground">Tài khoản của tôi</p>
                    <p className="text-[11px] text-muted-foreground truncate">{email}</p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />

                <DropdownMenuItem className="p-0">
                  <Link href="/wallets" className="flex items-center gap-2 text-xs w-full px-2 py-1.5 cursor-pointer">
                    <Landmark size={14} className="text-muted-foreground" />
                    <span>Ví &amp; Tài khoản</span>
                  </Link>
                </DropdownMenuItem>

                <DropdownMenuItem className="p-0">
                  <Link href="/settings" className="flex items-center gap-2 text-xs w-full px-2 py-1.5 cursor-pointer">
                    <Settings size={14} className="text-muted-foreground" />
                    <span>Cài đặt hệ thống</span>
                  </Link>
                </DropdownMenuItem>

                {/* Layout width (desktop-only preference, moved out of the header) */}
                <div className="hidden lg:block">
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 px-2 py-1">
                    <SlidersHorizontal size={12} />
                    Độ rộng nội dung
                  </DropdownMenuLabel>
                  {LAYOUT_OPTIONS.map((opt) => (
                    <DropdownMenuItem
                      key={opt.value}
                      onClick={() => changeLayoutWidth(opt.value)}
                      className={cn(
                        "flex items-center gap-2 text-xs px-2 py-1.5 cursor-pointer",
                        layoutWidth === opt.value && "font-semibold text-orange-900"
                      )}
                    >
                      <span className="w-3.5 flex justify-center text-orange-600 shrink-0">
                        {layoutWidth === opt.value && <Check size={13} />}
                      </span>
                      <span>{opt.label}</span>
                    </DropdownMenuItem>
                  ))}
                </div>

                <DropdownMenuSeparator />

                <DropdownMenuItem variant="destructive" className="p-0">
                  <form action={logout} className="w-full">
                    <button type="submit" className="w-full flex items-center gap-2 text-xs px-2 py-1.5 text-rose-600 cursor-pointer">
                      <LogOut size={14} />
                      <span>Đăng xuất</span>
                    </button>
                  </form>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Main Content Area — Dynamically Adapts to Sidebar & Layout Mode */}
        <main
          className={cn(
            "flex-1 w-full min-w-0 mx-auto transition-all duration-300 ease-in-out",
            layoutWidth === "full"
              ? "max-w-none px-3 sm:px-6 lg:px-8 xl:px-10 pt-4 pb-24 md:py-6"
              : layoutWidth === "standard"
              ? "max-w-[1400px] px-3 sm:px-6 lg:px-8 pt-4 pb-24 md:py-6"
              : isCollapsed
              ? "max-w-[1920px] 2xl:max-w-full px-3 sm:px-8 lg:px-10 xl:px-12 2xl:px-14 pt-4 pb-24 md:py-6"
              : "max-w-[1600px] 2xl:max-w-[1720px] px-3 sm:px-6 lg:px-8 xl:px-10 pt-4 pb-24 md:py-6"
          )}
        >
          <PageWrapper>{children}</PageWrapper>
        </main>

        {/* Mobile Floating Action Button (FAB) — Thêm nhanh giao dịch 1 chạm (ẩn ở các form để không đè nút Lưu) */}
        {pathname !== "/transactions/new" && !pathname.endsWith("/edit") && pathname !== "/import" && (
        <button
          type="button"
          onClick={() => setOverlay("quick-add")}
          aria-label="Thêm giao dịch mới"
          title="Thêm giao dịch mới"
          className="md:hidden fixed bottom-5 right-5 z-30 flex items-center gap-1.5 px-4 py-3 rounded-full bg-primary text-primary-foreground text-xs font-bold shadow-lg shadow-black/20 active:scale-95 transition-transform"
        >
          <Plus size={18} strokeWidth={2.5} />
          <span>Giao dịch</span>
        </button>
        )}
      </div>

      <OfflineSync />
      <PrivacyMask enabled={privacy} />
      {overlay === "palette" && (
        <CommandPalette
          wallets={wallets}
          onClose={() => setOverlay(null)}
          onQuickAdd={() => setOverlay("quick-add")}
          onTogglePrivacy={togglePrivacy}
          onShowShortcuts={() => setOverlay("shortcuts")}
        />
      )}
      {overlay === "quick-add" && <QuickAddDialog onClose={() => setOverlay(null)} />}
      {overlay === "shortcuts" && <ShortcutsDialog onClose={() => setOverlay(null)} />}
    </div>
  );
}
