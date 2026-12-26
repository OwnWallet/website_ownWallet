"use client";

import { useState, useTransition } from "react";
import { DollarSign } from "lucide-react";
import { toast } from "sonner";
import { getFxRate } from "@/actions/fx";
import { updateUsdExchangeRate } from "@/actions/subscriptions";
import { Button } from "@/components/ui/button";

export function ExchangeRateSection({ usdToVndRate }: { usdToVndRate: number }) {
  const [draft, setDraft] = useState(String(usdToVndRate));
  const [isPending, startTransition] = useTransition();
  const rate = Number(draft.replace(/[^\d]/g, ""));

  const save = () => {
    const fd = new FormData();
    fd.set("rate", String(rate));
    startTransition(async () => {
      const res = await updateUsdExchangeRate(fd);
      if ("error" in res && res.error) toast.error(res.error.rate?.[0] ?? "Tỷ giá không hợp lệ");
      else toast.success(`Đã lưu tỷ giá ${rate.toLocaleString("vi-VN")} ₫/$`);
    });
  };

  return (
    <section id="exchange-rate" className="space-y-3 scroll-mt-20">
      <div className="flex items-center gap-2">
        <DollarSign size={18} className="text-primary" />
        <h2 className="text-lg font-bold">Tỷ giá USD</h2>
      </div>
      <form
        className="card flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (rate) save();
        }}
      >
        <div>
          <label htmlFor="usd-rate" className="block text-xs font-medium text-muted-foreground mb-1.5">
            1 USD bằng bao nhiêu đồng
          </label>
          <input
            id="usd-rate"
            inputMode="numeric"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="w-40 rounded-lg border border-border-strong bg-background px-3 py-2 text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <Button type="submit" disabled={isPending || !rate || rate === usdToVndRate}>
          {isPending ? "Đang lưu..." : "Lưu tỷ giá"}
        </Button>
        <Button type="button" variant="outline" disabled={isPending} onClick={() => startTransition(async () => {
          const market = await getFxRate("USD");
          if (market) setDraft(String(Math.round(market)));
          else toast.error("Chưa lấy được tỷ giá, hãy nhập tay");
        })}>
          Lấy tỷ giá hôm nay
        </Button>
        <p className="basis-full text-xs text-muted-foreground">
          Dùng để quy đổi các gói đăng ký tính bằng USD chưa đặt tỷ giá riêng.
        </p>
      </form>
    </section>
  );
}
