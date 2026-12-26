import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  icon: LucideIcon;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Nút / bộ lọc bên phải tiêu đề */
  actions?: ReactNode;
  /** Màu ô biểu tượng (mặc định: cam thương hiệu) */
  iconClassName?: string;
  className?: string;
}

/**
 * Tiêu đề trang dùng chung — thay cho đoạn markup ".page-header + ô icon gradient" bị chép ở từng trang.
 * Tên trang nên lấy từ `pageTitle(href)` (lib/navigation) để khớp với menu.
 */
export function PageHeader({ icon: Icon, title, subtitle, actions, iconClassName, className }: PageHeaderProps) {
  return (
    <div className={cn("page-header", className)}>
      <div className="flex items-center gap-3 min-w-0 sm:flex-1 sm:basis-80">
        <div
          className={cn(
            "w-10 h-10 rounded-xl flex items-center justify-center text-white shadow-sm shrink-0",
            iconClassName ?? "bg-gradient-to-br from-orange-500 to-amber-600"
          )}
          aria-hidden="true"
        >
          <Icon size={20} />
        </div>
        <div className="min-w-0">
          <h1 className="page-header-title break-words">{title}</h1>
          {subtitle && <p className="page-header-subtitle">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap min-w-0">{actions}</div>}
    </div>
  );
}
