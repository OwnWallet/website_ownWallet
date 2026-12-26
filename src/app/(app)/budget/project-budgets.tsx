"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createProjectBudget, deleteProjectBudget } from "@/actions/budgets";
import { ModalFrame } from "@/components/ui/modal-frame";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import type { ProjectBudgetView } from "@/lib/project-budgets-db";
import { formatCurrency, formatMetric } from "@/lib/utils";

export function ProjectBudgets({ projects, tagNames }: { projects: ProjectBudgetView[]; tagNames: string[] }) {
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState<number | string>("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<{ error?: string }>, done: string, after?: () => void) {
    setBusy(true);
    const res = await action().catch(() => ({ error: "Không thể lưu. Vui lòng thử lại." }));
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    toast.success(done);
    after?.();
  }

  return (
    <section className="card space-y-4" aria-labelledby="project-budgets">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="project-budgets" className="text-base font-bold text-foreground">Ngân sách dự án</h2>
          <p className="text-xs text-muted-foreground">Trọn gói cho một chuyến đi hay sự kiện, gom theo nhãn, không tính theo tháng.</p>
        </div>
        <button type="button" onClick={() => setAdding(true)} className="btn-secondary py-2 px-3 text-xs inline-flex items-center gap-1.5">
          <Plus size={14} /> Thêm dự án
        </button>
      </div>
      {projects.length > 0 && (
        <ul className="divide-y divide-border">
          {projects.map((p) => (
            <li key={p.id} className="py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    <Link href={`/transactions?month=ALL&year=ALL&wallet=ALL&q=${encodeURIComponent(`#${p.tag}`)}`} className="text-primary font-semibold hover:underline">#{p.tag}</Link>
                    {" · "}{p.period}
                  </p>
                </div>
                <button type="button" disabled={busy} aria-label={`Xóa ngân sách ${p.name}`} onClick={() => run(() => deleteProjectBudget(p.id), "Đã xóa ngân sách dự án, giao dịch và nhãn giữ nguyên")} className="p-2 text-muted-foreground hover:text-rose-600 cursor-pointer">
                  <Trash2 size={15} />
                </button>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full rounded-full ${p.percent >= 100 ? "bg-rose-600" : p.percent >= 80 ? "bg-amber-500" : "bg-emerald-600"}`} style={{ width: `${Math.min(100, p.percent)}%` }} />
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatCurrency(p.spent)} / {formatCurrency(p.limit)} ({formatMetric(p.percent)}%)
              </p>
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <ModalFrame onClose={() => setAdding(false)} aria-labelledby="add-project" className="max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
          <h2 id="add-project" className="text-base font-bold text-foreground mb-3">Ngân sách dự án mới</h2>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              run(() => createProjectBudget(fd), "Đã tạo ngân sách dự án", () => {
                setAdding(false);
                setLimit("");
              });
            }}
          >
            <div>
              <label htmlFor="project-name" className="form-label">Tên</label>
              <input id="project-name" name="name" required maxLength={80} placeholder="VD: Chuyến đi Đà Lạt" className="form-input" />
            </div>
            <div>
              <label htmlFor="project-tag" className="form-label">Nhãn gom chi tiêu</label>
              <input id="project-tag" name="tag" required maxLength={40} list="project-tags" placeholder="VD: DuLichDaLat" className="form-input" />
              <datalist id="project-tags">{tagNames.map((n) => <option key={n} value={n} />)}</datalist>
            </div>
            <div>
              <label htmlFor="project-limit" className="form-label">Hạn mức</label>
              <SmartCurrencyInput id="project-limit" name="limitAmount" value={limit} onChangeValue={setLimit} required className="form-input" showQuickButtons />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="project-start" className="form-label">Từ ngày</label>
                <input id="project-start" name="startDate" type="date" className="form-input" />
              </div>
              <div>
                <label htmlFor="project-end" className="form-label">Đến ngày</label>
                <input id="project-end" name="endDate" type="date" className="form-input" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAdding(false)} className="btn-secondary py-2 px-4 text-sm">Hủy</button>
              <button type="submit" disabled={busy} className="btn-primary py-2 px-4 text-sm disabled:opacity-60">Tạo</button>
            </div>
          </form>
        </ModalFrame>
      )}
    </section>
  );
}
