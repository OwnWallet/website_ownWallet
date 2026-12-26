"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { getNotifications } from "@/actions/quick";
import type { Notice, NoticeLevel } from "@/lib/notifications";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const DOT: Record<NoticeLevel, string> = { danger: "bg-rose-600", warning: "bg-amber-500", info: "bg-sky-500" };

export function NotificationBell() {
  const [notices, setNotices] = useState<Notice[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    getNotifications()
      .then((n) => {
        setNotices(n);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(load, [load]);

  const count = notices?.length ?? 0;
  const urgent = notices?.some((n) => n.level === "danger");
  return (
    <DropdownMenu onOpenChange={(open) => open && load()}>
      <DropdownMenuTrigger
        aria-label={count > 0 ? `Thông báo (${count})` : "Thông báo"}
        className="relative p-2 rounded-xl border border-border bg-card hover:bg-muted/70 text-slate-700 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Bell size={16} aria-hidden="true" />
        {count > 0 && (
          <span
            className={cn(
              "absolute -top-1.5 -right-1.5 min-w-4.5 h-4.5 px-1 rounded-full text-[10px] font-bold text-white flex items-center justify-center",
              urgent ? "bg-rose-600" : "bg-amber-700"
            )}
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-1.5rem)] max-h-[70dvh] overflow-y-auto p-1.5 bg-card border-border shadow-lg">
        <p className="px-2 py-1.5 text-xs font-bold text-foreground">Cần chú ý</p>
        {failed ? (
          <p className="px-2 py-4 text-xs text-rose-700">Không tải được thông báo. Mở lại để thử lần nữa.</p>
        ) : notices === null ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">Đang tải...</p>
        ) : count === 0 ? (
          <p className="px-2 py-4 text-xs text-muted-foreground">Không có khoản nào đến hạn hay vượt ngân sách.</p>
        ) : (
          notices.map((n) => (
            <DropdownMenuItem key={n.id} className="p-0">
              <Link href={n.href} className="flex items-start gap-2.5 w-full px-2 py-2 cursor-pointer">
                <span className={cn("mt-1.5 w-2 h-2 rounded-full shrink-0", DOT[n.level])} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-foreground">{n.title}</span>
                  <span className="block text-[11px] text-muted-foreground">{n.detail}</span>
                </span>
              </Link>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
