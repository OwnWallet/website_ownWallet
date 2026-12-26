import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { db } from "@/lib/db";

/** Các bước đầu tiên cho tài khoản mới; tự ẩn khi đã làm xong */
export async function GettingStarted({ userId }: { userId: string }) {
  const [wallet, tx, budget] = await Promise.all([
    db.orm.public.Wallet.select("id").where({ userId }).first(),
    db.orm.public.Transaction.select("id").where({ userId }).first(),
    db.orm.public.Budget.select("id").where({ userId }).first(),
  ]);
  if (wallet && tx) return null;

  const steps = [
    { done: Boolean(wallet), title: "Tạo ví hoặc tài khoản", detail: "Nhập số dư hiện có để tổng tiền khớp thực tế", href: "/wallets" },
    { done: Boolean(tx), title: "Đưa giao dịch vào sổ", detail: "Nhập sao kê ngân hàng, hoặc bấm N để ghi từng khoản", href: "/import" },
    { done: Boolean(budget), title: "Đặt ngân sách", detail: "Chọn hạn mức cho vài danh mục chi nhiều nhất", href: "/budget" },
  ];
  return (
    <section aria-labelledby="getting-started" className="card p-5 border-border bg-card">
      <h2 id="getting-started" className="text-base font-bold text-foreground">Bắt đầu với OwnWallet</h2>
      <ol className="mt-3 divide-y divide-border">
        {steps.map((s) => (
          <li key={s.href}>
            <Link href={s.href} className="flex items-center gap-3 py-3 hover:bg-muted/50 -mx-2 px-2 rounded-lg">
              {s.done ? (
                <CheckCircle2 size={20} className="text-emerald-600 shrink-0" aria-label="Đã xong" />
              ) : (
                <Circle size={20} className="text-slate-400 shrink-0" aria-label="Chưa làm" />
              )}
              <span>
                <span className="block text-sm font-semibold text-foreground">{s.title}</span>
                <span className="block text-xs text-muted-foreground">{s.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
