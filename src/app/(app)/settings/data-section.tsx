"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DatabaseBackup, Download, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { restoreFromBackup } from "@/actions/backup";

export function DataSection() {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [restoring, setRestoring] = useState(false);

  async function restore(file: File) {
    setRestoring(true);
    try {
      const res = await restoreFromBackup(await file.text());
      if ("error" in res) return void toast.error(res.error, { duration: 10_000 });
      toast.success(`Đã khôi phục ${res.counts.Transaction} giao dịch, ${res.counts.Wallet} ví`);
      router.refresh();
    } catch {
      toast.error("Không thể khôi phục. File có thể quá lớn hoặc mất kết nối.");
    } finally {
      setRestoring(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <section id="backup" className="space-y-3 scroll-mt-20">
      <div className="flex items-center gap-2">
        <DatabaseBackup size={18} className="text-primary" />
        <h2 className="text-lg font-bold">Sao lưu &amp; khôi phục</h2>
      </div>
      <div className="card space-y-3 text-sm">
        <p className="text-muted-foreground">
          File sao lưu chứa toàn bộ giao dịch, ví, nợ, mục tiêu, đầu tư, ngân sách và gói đăng ký. Không gồm ảnh hóa đơn, thùng rác,
          mật khẩu và API key. File không được mã hóa, hãy cất ở nơi riêng tư.
        </p>
        <div className="flex flex-wrap gap-2">
          <a href="/api/backup" download className="btn-primary py-2 px-4 text-sm inline-flex items-center gap-1.5">
            <Download size={15} aria-hidden="true" /> Tải file sao lưu
          </a>
          <button
            type="button"
            disabled={restoring}
            onClick={() => fileRef.current?.click()}
            className="btn-secondary py-2 px-4 text-sm inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {restoring ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} aria-hidden="true" />}
            Khôi phục từ file
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label="Chọn file sao lưu"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) restore(file);
            }}
          />
        </div>
        <p className="text-xs text-muted-foreground">Chỉ khôi phục được vào tài khoản chưa có dữ liệu, nên không thể ghi đè dữ liệu đang có.</p>
      </div>
    </section>
  );
}
