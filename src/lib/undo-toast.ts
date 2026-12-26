import { toast } from "sonner";
import { undoDelete } from "@/actions/trash";

/** Thông báo xóa giao dịch kèm nút Hoàn tác (10 giây; sau đó vẫn khôi phục được trong Thùng rác) */
export function toastDeleted(message: string, batchId: string | undefined) {
  if (!batchId) return void toast.success(message);
  toast.success(message, {
    duration: 10_000,
    action: {
      label: "Hoàn tác",
      onClick: () => {
        undoDelete(batchId)
          .then((res) => {
            if ("error" in res) return void toast.error(res.error);
            if (res.warning) toast.warning(res.warning);
            else toast.success(`Đã khôi phục ${res.count} giao dịch`);
          })
          .catch(() => toast.error("Không thể khôi phục. Hãy thử lại trong Thùng rác."));
      },
    },
  });
}
