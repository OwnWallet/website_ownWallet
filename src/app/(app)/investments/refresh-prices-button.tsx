"use client";

import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { refreshPrices } from "@/actions/investments";

export function RefreshPricesButton() {
  const [pending, startTransition] = useTransition();
  const refresh = () =>
    startTransition(async () => {
      const res = await refreshPrices();
      if ("error" in res) return void toast.error(res.error);
      if (res.missing.length > 0) toast.warning(`Không lấy được giá: ${res.missing.join(", ")}. Kiểm tra lại mã.`);
      if (res.updated > 0) toast.success(`Đã cập nhật giá ${res.updated} khoản`);
    });
  return (
    <button type="button" onClick={refresh} disabled={pending} className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold hover:bg-muted disabled:opacity-60 cursor-pointer">
      <RefreshCw size={16} className={pending ? "animate-spin" : ""} /> Cập nhật giá
    </button>
  );
}
