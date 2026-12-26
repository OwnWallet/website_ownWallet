import Link from "next/link";
import { cn } from "@/lib/utils";

/** Các phần của một trang, mỗi phần là một đường dẫn riêng nên giữ được khi tải lại hoặc chia sẻ */
export function LinkTabs({ label, tabs, active }: { label: string; tabs: { key: string; label: string; href: string }[]; active: string }) {
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "shrink-0 whitespace-nowrap rounded-lg px-3.5 py-2.5 text-sm font-semibold transition-colors",
            t.key === active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
