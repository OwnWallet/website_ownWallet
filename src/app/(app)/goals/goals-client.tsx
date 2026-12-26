"use client";

import { ModalFrame } from "@/components/ui/modal-frame";
import { useState, useTransition } from "react";
import {
  Trash2,
  Target,
  Plus,
  Edit2,
  History,
  Loader2,
  X,
  Check,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { formatCurrency, calcPercent, formatMetric, formatDate, toDate, toVNDateInputValue } from "@/lib/utils";
import { createGoal, updateGoal, deleteGoal, contributeToGoal, withdrawFromGoal } from "@/actions/goals";
import { SmartCurrencyInput } from "@/components/ui/smart-currency-input";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";

interface ContributionItem {
  id: string;
  amount: number;
  note?: string | null;
  recordedAt: string;
  goalWithdraw: boolean;
}

export interface GoalItem {
  id: string;
  name: string;
  icon: string | null;
  emergencyMonths: number | null;
  pace: { monthlyNeeded: number | null; monthlyActual: number; projectedAt: string | null; onTrack: boolean | null } | null;
  targetAmount: number;
  savedAmount: number;
  deadline: string | null;
  note: string | null;
  contributions: ContributionItem[];
}

interface WalletOption {
  id: string;
  name: string;
  bankName?: string | null;
  currentBalance?: number;
  isDefault?: boolean;
}

interface GoalsClientProps {
  goals: GoalItem[];
  wallets: WalletOption[];
  monthlySpending: number;
}

function PaceNote({ pace, hasDeadline }: { pace: NonNullable<GoalItem["pace"]>; hasDeadline: boolean }) {
  const needed = pace.monthlyNeeded !== null && `Cần góp ${formatCurrency(pace.monthlyNeeded)}/tháng để kịp hạn. `;
  const current =
    pace.monthlyActual > 0
      ? `Đang góp ${formatCurrency(pace.monthlyActual)}/tháng${pace.projectedAt ? `, dự kiến đạt vào ${formatDate(pace.projectedAt)}` : ""}.`
      : "Chưa góp thêm trong 90 ngày qua.";
  return (
    <p className={`text-xs ${hasDeadline && pace.onTrack === false ? "text-amber-800 font-medium" : "text-muted-foreground"}`}>
      {needed}
      {current}
    </p>
  );
}

function GoalExtras({ icon, emergencyMonths, idPrefix }: { icon: string | null; emergencyMonths: number | null; idPrefix: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div>
        <label className="form-label" htmlFor={`${idPrefix}-icon`}>Biểu tượng</label>
        <input id={`${idPrefix}-icon`} name="icon" maxLength={8} defaultValue={icon ?? ""} placeholder="🏠" className="form-input" />
      </div>
      <div>
        <label className="form-label" htmlFor={`${idPrefix}-emergency`}>Quỹ khẩn cấp (số tháng)</label>
        <input id={`${idPrefix}-emergency`} name="emergencyMonths" type="number" min={1} max={24} defaultValue={emergencyMonths ?? ""} placeholder="VD: 6" className="form-input" />
      </div>
      <p className="col-span-2 text-xs text-muted-foreground">Nếu nhập số tháng, số tiền mục tiêu tự tính theo mức chi trung bình của bạn.</p>
    </div>
  );
}

export function GoalsClient({ goals, wallets, monthlySpending }: GoalsClientProps) {
  const defaultWallet = wallets.find((w) => w.isDefault) || wallets[0];
  const [deleteTarget, setDeleteTarget] = useState<GoalItem | null>(null);
  const [editingGoal, setEditingGoal] = useState<GoalItem | null>(null);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [newTargetAmount, setNewTargetAmount] = useState<number | string>("");
  const [editTargetAmount, setEditTargetAmount] = useState<number | string>("");
  const [contribAmounts, setContribAmounts] = useState<Record<string, number | string>>({});
  const [contribWallets, setContribWallets] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const handleCreateGoal = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    const fd = new FormData(formEl);
    startTransition(async () => {
      const res = await createGoal(fd);
      if ((res as any)?.error) {
        const err = (res as any).error;
        const msg = typeof err === "string" ? err : Object.values(err).flat()[0] || "Không thể tạo mục tiêu";
        toast.error(String(msg));
      } else {
        toast.success("Đã tạo mục tiêu tiết kiệm mới!");
        formEl.reset();
        setNewTargetAmount("");
      }
    });
  };

  const handleUpdateGoal = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingGoal) return;
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await updateGoal(editingGoal.id, fd);
      if ((res as any)?.error) {
        const err = (res as any).error;
        const msg = typeof err === "string" ? err : Object.values(err).flat()[0] || "Không thể cập nhật mục tiêu";
        toast.error(String(msg));
      } else {
        toast.success(`Đã cập nhật mục tiêu "${editingGoal.name}"`);
        setEditingGoal(null);
      }
    });
  };

  const handleContribute = (goal: GoalItem, e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const withdraw = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "withdraw";
    startTransition(async () => {
      const res = await (withdraw ? withdrawFromGoal : contributeToGoal)(goal.id, fd);
      if ((res as any)?.error) {
        const err = (res as any).error;
        const msg = typeof err === "string" ? err : Object.values(err).flat()[0] || withdraw ? "Không thể rút tiền" : "Không thể nạp tiền";
        toast.error(String(msg));
      } else {
        toast.success(withdraw ? `Đã rút tiền từ "${goal.name}"` : `Đã nạp tiền vào "${goal.name}"`);
        setContribAmounts((prev) => ({ ...prev, [goal.id]: "" }));
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Goals Grid */}
      {goals.length === 0 ? (
        <div className="empty-state">
          <span className="empty-state-icon">🎯</span>
          <h2 className="empty-state-title">Chưa có mục tiêu nào</h2>
          <p className="empty-state-desc">Hãy tạo mục tiêu tiết kiệm đầu tiên bên dưới để bắt đầu theo dõi tiến độ!</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 stagger-children">
          {goals.map((goal) => {
            const percent = calcPercent(goal.savedAmount, goal.targetAmount);
            const remaining = Math.max(0, goal.targetAmount - goal.savedAmount);
            const isCompleted = goal.savedAmount >= goal.targetAmount;
            const isHistoryOpen = expandedHistoryId === goal.id;

            let daysLeft: number | null = null;
            if (goal.deadline) {
              const diffTime = toDate(goal.deadline).getTime() - new Date().getTime();
              daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            }

            const selectedWalletForGoal =
              contribWallets[goal.id] ?? (defaultWallet?.id || "NONE");

            return (
              <div
                key={goal.id}
                className="card space-y-4 flex flex-col justify-between min-w-0 group hover:border-purple-200 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex justify-between items-start gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-bold text-lg truncate">{goal.icon && `${goal.icon} `}{goal.name}</h3>
                        {isCompleted && (
                          <span className="shrink-0 whitespace-nowrap text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                            Hoàn thành 🎉
                          </span>
                        )}
                      </div>
                      {goal.note && <p className="text-sm text-muted-foreground mt-1 break-words">{goal.note}</p>}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {daysLeft !== null && (
                        <div
                          className={`whitespace-nowrap text-xs px-2 py-0.5 rounded-lg border font-semibold ${
                            daysLeft < 30 && !isCompleted
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-slate-50 text-muted-foreground border-slate-200"
                          }`}
                        >
                          {daysLeft > 0 ? `Còn ${daysLeft} ngày` : "Quá hạn"}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGoal(goal);
                          setEditTargetAmount(goal.targetAmount);
                        }}
                        title="Chỉnh sửa mục tiêu"
                        aria-label={`Chỉnh sửa mục tiêu ${goal.name}`}
                        className="p-2 rounded-lg text-muted-foreground hover:text-purple-600 hover:bg-purple-50 transition-colors cursor-pointer opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/50"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(goal)}
                        title="Xóa mục tiêu"
                        aria-label={`Xóa mục tiêu ${goal.name}`}
                        className="p-2 rounded-lg text-muted-foreground hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer opacity-100 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400/50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-bold text-purple-600">{formatMetric(percent)}%</span>
                      <span className="text-muted-foreground text-xs">
                        Còn thiếu: <strong className="text-foreground whitespace-nowrap">{formatCurrency(remaining)}</strong>
                      </span>
                    </div>
                    <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200/60">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          isCompleted
                            ? "bg-gradient-to-r from-emerald-500 to-emerald-400"
                            : "bg-gradient-to-r from-purple-600 to-violet-500"
                        }`}
                        style={{ width: `${Math.min(percent, 100)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap justify-between gap-x-2 gap-y-0.5 text-xs text-muted-foreground pt-0.5">
                      <span>
                        Đã nạp: <strong className="text-foreground whitespace-nowrap">{formatCurrency(goal.savedAmount)}</strong>
                      </span>
                      <span>
                        Mục tiêu: <span className="whitespace-nowrap">{formatCurrency(goal.targetAmount)}</span>
                      </span>
                    </div>
                  </div>

                  {goal.emergencyMonths && (
                    <p className="text-xs text-muted-foreground">
                      {monthlySpending > 0
                        ? `Bằng ${goal.emergencyMonths} tháng chi tiêu, trung bình ${formatCurrency(monthlySpending)}/tháng.`
                        : `Sẽ tính theo ${goal.emergencyMonths} tháng chi tiêu khi có đủ một tháng dữ liệu.`}
                    </p>
                  )}
                  {goal.pace && <PaceNote pace={goal.pace} hasDeadline={goal.deadline !== null} />}

                  {/* Contribution History Toggle */}
                  {goal.contributions.length > 0 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setExpandedHistoryId(isHistoryOpen ? null : goal.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-purple-700 hover:text-purple-900 cursor-pointer"
                      >
                        <History size={13} />
                        <span>
                          {isHistoryOpen
                            ? "Ẩn lịch sử"
                            : `Xem lịch sử (${goal.contributions.length} lần)`}
                        </span>
                      </button>

                      {isHistoryOpen && (
                        <div className="mt-2 max-h-36 overflow-y-auto space-y-1.5 rounded-xl bg-slate-50 p-2.5 border border-slate-200/70 text-xs">
                          {goal.contributions.map((c) => (
                            <div key={c.id} className="flex items-center justify-between gap-2">
                              <span className="text-muted-foreground truncate">
                                {formatDate(c.recordedAt)}
                              </span>
                              <span className={`font-bold shrink-0 ${c.goalWithdraw ? "text-rose-600" : "text-emerald-600"}`}>
                                {c.goalWithdraw ? "−" : "+"}{formatCurrency(c.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Contribution form with Wallet Selector */}
                {(!isCompleted || goal.savedAmount > 0) && (
                  <div className="pt-3 border-t border-border">
                    <form onSubmit={(e) => handleContribute(goal, e)} className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Wallet size={13} className="text-muted-foreground shrink-0" />
                        <select
                          name="walletId"
                          value={selectedWalletForGoal}
                          onChange={(e) =>
                            setContribWallets((prev) => ({ ...prev, [goal.id]: e.target.value }))
                          }
                          aria-label={`Ví nạp hoặc rút cho ${goal.name}`}
                          className="text-xs bg-slate-50 border border-border rounded-lg px-2 py-1.5 text-foreground font-medium flex-1 min-w-0 focus:outline-none focus:border-purple-400"
                        >
                          {wallets.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.name} ({formatCurrency(w.currentBalance ?? 0)})
                            </option>
                          ))}
                          <option value="NONE">Không đổi số dư ví</option>
                        </select>
                      </div>

                      <div className="flex flex-wrap sm:flex-nowrap gap-2 items-start">
                        <SmartCurrencyInput
                          name="amount"
                          value={contribAmounts[goal.id] ?? ""}
                          onChangeValue={(val) =>
                            setContribAmounts((prev) => ({ ...prev, [goal.id]: val }))
                          }
                          placeholder="Số tiền (₫)"
                          className="form-input flex-1 min-w-0 text-sm py-2"
                          containerClassName="flex-1 min-w-[160px] sm:min-w-0"
                          required
                        />
                        <button
                          type="submit"
                          disabled={isPending}
                          className="btn-primary shrink-0 py-2 px-3.5 text-xs whitespace-nowrap cursor-pointer disabled:opacity-60"
                        >
                          {isPending ? <Loader2 size={14} className="animate-spin" /> : "Nạp"}
                        </button>
                        {goal.savedAmount > 0 && (
                          <button
                            type="submit"
                            value="withdraw"
                            disabled={isPending}
                            className="shrink-0 rounded-xl border border-border py-2 px-3.5 text-xs font-semibold hover:bg-muted cursor-pointer disabled:opacity-60"
                          >
                            Rút
                          </button>
                        )}
                      </div>
                    </form>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Goal Modal */}
      {editingGoal && (
        <ModalFrame onClose={() => setEditingGoal(null)} dismissOnBackdrop className="bg-card border border-border rounded-2xl shadow-xl max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain p-5 space-y-4" aria-labelledby="edit-goal-title">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <h3 id="edit-goal-title" className="min-w-0 truncate text-base font-bold text-foreground" title={editingGoal.name}>
                Chỉnh sửa mục tiêu: {editingGoal.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingGoal(null)}
                aria-label="Đóng hộp thoại"
                className="shrink-0 p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleUpdateGoal} className="space-y-3.5">
              <div>
                <label className="form-label form-label-required">Tên mục tiêu</label>
                <input
                  type="text"
                  name="name"
                  defaultValue={editingGoal.name}
                  required
                  className="form-input"
                />
              </div>

              <div>
                <label className="form-label form-label-required">Số tiền mục tiêu (₫)</label>
                <SmartCurrencyInput
                  name="targetAmount"
                  value={editTargetAmount}
                  onChangeValue={(val) => setEditTargetAmount(val)}
                  required
                  className="form-input"
                  showQuickButtons
                  showWordsPreview
                />
              </div>

              <div>
                <label className="form-label">Hạn chót</label>
                <input
                  type="date"
                  name="deadline"
                  defaultValue={
                    editingGoal.deadline ? toVNDateInputValue(editingGoal.deadline) : ""
                  }
                  className="form-input"
                />
              </div>

              <div>
                <label className="form-label">Ghi chú</label>
                <input
                  type="text"
                  name="note"
                  defaultValue={editingGoal.note || ""}
                  className="form-input"
                />
              </div>
              <GoalExtras icon={editingGoal.icon} emergencyMonths={editingGoal.emergencyMonths} idPrefix="edit-goal" />

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingGoal(null)}
                  className="px-4 py-2 rounded-xl border border-border text-xs font-semibold text-muted-foreground hover:bg-slate-100 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="btn-primary py-2 px-5 text-xs cursor-pointer disabled:opacity-60"
                >
                  {isPending ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Check size={14} />
                  )}
                  Lưu thay đổi
                </button>
              </div>
            </form>
          </ModalFrame>
      )}

      {/* Add Goal Form */}
      <div className="card bg-gradient-to-br from-purple-50/50 to-white border-purple-200/60">
        <div className="flex items-center gap-2 mb-5">
          <div className="w-8 h-8 shrink-0 rounded-lg bg-purple-100 flex items-center justify-center">
            <Plus size={16} className="text-purple-600" />
          </div>
          <h2 className="text-lg font-bold text-foreground">Tạo mục tiêu tiết kiệm mới</h2>
        </div>
        <form onSubmit={handleCreateGoal} className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <div>
            <label className="form-label form-label-required">Tên mục tiêu</label>
            <input
              type="text"
              name="name"
              required
              className="form-input"
              placeholder="VD: Mua xe máy, Quỹ khẩn cấp 6 tháng..."
            />
          </div>
          <div>
            <label className="form-label form-label-required">Số tiền mục tiêu (₫)</label>
            <SmartCurrencyInput
              name="targetAmount"
              value={newTargetAmount}
              onChangeValue={(val) => setNewTargetAmount(val)}
              required
              className="form-input"
              placeholder="VD: 50.000.000"
              showQuickButtons
              showWordsPreview
            />
          </div>
          <div>
            <label className="form-label">Hạn chót (không bắt buộc)</label>
            <input type="date" name="deadline" className="form-input" />
          </div>
          <div>
            <label className="form-label">Ghi chú</label>
            <input
              type="text"
              name="note"
              className="form-input"
              placeholder="Thêm mô tả ngắn..."
            />
          </div>
          <GoalExtras icon={null} emergencyMonths={null} idPrefix="new-goal" />
          <div className="md:col-span-2 flex justify-end mt-2">
            <button
              type="submit"
              disabled={isPending}
              className="w-full sm:w-auto btn-primary py-2.5 px-8 flex justify-center cursor-pointer disabled:opacity-60"
            >
              {isPending ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Target size={16} />
              )}
              {isPending ? "Đang tạo..." : "Tạo mục tiêu"}
            </button>
          </div>
        </form>
      </div>

      {/* Delete Goal Confirmation */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-rose-600">Xác nhận xóa mục tiêu</AlertDialogTitle>
            <AlertDialogDescription>
              Bạn có chắc chắn muốn xóa mục tiêu &ldquo;{deleteTarget?.name}&rdquo;? Các giao dịch tiết kiệm trước đó sẽ vẫn được giữ lại trong sổ giao dịch.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteTarget(null)}>Hủy bỏ</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={async () => {
                if (deleteTarget) {
                  const res = await deleteGoal(deleteTarget.id);
                  if ((res as any)?.error) {
                    toast.error(String((res as any).error));
                  } else {
                    toast.success("Đã xóa mục tiêu tiết kiệm");
                  }
                  setDeleteTarget(null);
                }
              }}
            >
              Xóa mục tiêu
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

