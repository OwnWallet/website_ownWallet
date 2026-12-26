"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { WifiOff } from "lucide-react";
import { toast } from "sonner";
import { syncOfflineItems } from "@/actions/inbox";
import { addOfflineItem, readOfflineQueue, removeOfflineItems } from "@/lib/offline-queue";

const subscribe = (cb: () => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

/** Cài service worker, cho ghi tạm khi mất mạng và gửi lên khi có mạng lại */
export function OfflineSync() {
  const router = useRouter();
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState(0);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);

  useEffect(() => {
    if (!online) return;
    const items = readOfflineQueue().slice(0, 200);
    if (items.length === 0) return;
    syncOfflineItems(items)
      .then(({ done, unread }) => {
        removeOfflineItems([...done, ...unread.map((u) => u.id)]);
        setSaved(0);
        if (done.length > 0) {
          toast.success(`Đã đưa ${done.length} khoản ghi lúc mất mạng vào Hộp thư`, { action: { label: "Xem", onClick: () => router.push("/inbox") } });
        }
        for (const u of unread) toast.error(`Không thấy số tiền trong "${u.text}". Hãy ghi lại khoản này.`, { duration: Infinity });
      })
      // Vẫn còn trong hàng đợi, lần mở trang sau gửi lại
      .catch(() => {});
  }, [online, router]);

  if (online) return null;
  return (
    <form
      className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 shadow-lg"
      onSubmit={(e) => {
        e.preventDefault();
        if (!/\d/.test(text)) return void toast.warning("Thêm số tiền, ví dụ: ăn trưa 65k");
        addOfflineItem(text.trim());
        setText("");
        setSaved((n) => n + 1);
      }}
    >
      <WifiOff size={16} aria-hidden="true" />
      <span role="status" className="font-semibold">{saved > 0 ? `Mất mạng, đã ghi tạm ${saved} khoản` : "Mất mạng"}</span>
      <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} aria-label="Ghi tạm một khoản" placeholder="Ghi tạm: ăn trưa 65k" className="form-input min-w-40 flex-1" />
      <button type="submit" disabled={!text.trim()} className="btn-primary px-3.5 py-2 text-sm disabled:opacity-60">Ghi tạm</button>
    </form>
  );
}
