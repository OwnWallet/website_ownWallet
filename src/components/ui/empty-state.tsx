import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface EmptyStateProps {
  /** Emoji hoặc icon */
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Nút hành động (VD: "Thêm giao dịch") */
  action?: ReactNode;
  className?: string;
}

/** Trạng thái trống dùng chung (dựa trên các lớp .empty-state có sẵn trong globals.css) */
export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn("empty-state", className)} role="status">
      {icon && (
        <span className="empty-state-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <p className="empty-state-title">{title}</p>
      {description && <p className="empty-state-desc">{description}</p>}
      {action && <div className="flex justify-center">{action}</div>}
    </div>
  );
}
