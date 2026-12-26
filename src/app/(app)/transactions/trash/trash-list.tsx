"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { purgeTrash, restoreTrashGroup } from "@/actions/trash";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { parseTransactionNote } from "@/lib/constants";
import { formatCurrency, formatDate } from "@/lib/utils";

export interface TrashEntry {
  groupId: string;
  deletedAt: string;
  daysLeft: number;
  items: {
    id: string;
    amount: string;
    type: "INCOME" | "EXPENSE";
    note: string | null;
    recordedAt: string;
    categoryName: string | null;
    walletName: string | null;
  }[];
}

export function TrashList({ entries }: { entries: TrashEntry[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  /** groupId cần xóa vĩnh viễn, "ALL" = dọn sạch */
  const [confirming, setConfirming] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<{ error: string } | { success: true; count: number; warning?: string | null }>, done: (n: number) => string) {
    if (busy) return;
    setBusy(key);
    try {
      const res = await action();
      if ("error" in res) toast.error(res.error);
      else if (res.warning) toast.warning(res.warning);
      else toast.success(done(res.count));
      router.refresh();
    } catch {
      toast.error("Có lỗi xảy ra. Vui lòng thử lại.");
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <Link href="/transactions" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft size={16} aria-hidden="true" /> Sổ giao dịch
        </Link>
        {entries.length > 0 && (
          <Button type="button" variant="destructive" size="sm" disabled={busy !== null} onClick={() => setConfirming("ALL")}>
            <Trash2 size={14} aria-hidden="true" /> Dọn sạch thùng rác
          </Button>
        )}
      </div>

      {entries.length === 0 ? (
        <EmptyState icon="🗑️" title="Thùng rác trống" description="Giao dịch bạn xóa sẽ nằm ở đây để có thể khôi phục." />
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <li key={entry.groupId} className="card flex flex-col sm:flex-row sm:items-center gap-3 p-4">
              <div className="min-w-0 flex-1 space-y-2">
                {entry.items.map((tx) => (
                  <div key={tx.id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">
                        {(tx.note && parseTransactionNote(tx.note).description) || tx.note || tx.categoryName || "Giao dịch"}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {[tx.categoryName, tx.walletName, formatDate(tx.recordedAt)].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className={`text-sm font-bold whitespace-nowrap ${tx.type === "INCOME" ? "text-income" : "text-expense"}`}>
                      {tx.type === "INCOME" ? "+" : "-"}
                      {formatCurrency(Number(tx.amount))}
                    </span>
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">
                  Xóa ngày {formatDate(entry.deletedAt)} · {entry.daysLeft > 0 ? `còn ${entry.daysLeft} ngày` : "sắp bị dọn"}
                </p>
              </div>
              <div className="flex gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy !== null}
                  onClick={() => run(entry.groupId, () => restoreTrashGroup(entry.groupId), (n) => `Đã khôi phục ${n} giao dịch`)}
                >
                  <RotateCcw size={14} aria-hidden="true" /> {busy === entry.groupId ? "Đang xử lý..." : "Khôi phục"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy !== null}
                  aria-label="Xóa vĩnh viễn"
                  title="Xóa vĩnh viễn"
                  onClick={() => setConfirming(entry.groupId)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && !busy && setConfirming(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirming === "ALL" ? "Dọn sạch thùng rác?" : "Xóa vĩnh viễn?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirming === "ALL" ? "Mọi giao dịch trong thùng rác" : "Giao dịch này"} và ảnh chứng từ đi kèm sẽ bị xóa hẳn, không thể khôi phục.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy !== null}>Hủy bỏ</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy !== null}
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={(e) => {
                e.preventDefault();
                const target = confirming;
                if (target) run(target, () => purgeTrash(target === "ALL" ? undefined : target), (n) => `Đã xóa vĩnh viễn ${n} giao dịch`);
              }}
            >
              {busy ? "Đang xóa..." : "Xóa vĩnh viễn"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
