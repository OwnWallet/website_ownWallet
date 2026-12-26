import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { redirect } from "next/navigation";
import { getWallets } from "@/actions/wallets";
import { getMarketPrices } from "@/lib/market-prices";
import { WalletsClient } from "./wallets-client";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: pageTitle("/wallets"),
  description: "Quản lý các tài khoản ngân hàng (TPBank, Techcombank...) và theo dõi số dư thực tế.",
};

export default async function WalletsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const [wallets, unassignedCount] = await Promise.all([
    getWallets(),
    // Chỉ cần số lượng → COUNT trong DB thay vì tải toàn bộ giao dịch chưa gán ví
    db.orm.public.Transaction.where({ userId, walletId: null }).aggregate((a) => ({ n: a.count() })),
  ]);

  const codes = [...new Set((wallets as any[]).filter((w) => w.original).map((w) => `FX:${w.currency}`))];
  const rates = await getMarketPrices(codes);
  const withForeign = (wallets as any[]).map((w) => {
    if (!w.original) return { ...w, foreign: null };
    const rate = rates.get(`FX:${w.currency}`)?.price;
    // Giao dịch chưa ghi số ngoại tệ thì quy đổi theo tỷ giá hôm nay
    const amount = w.original.known + (rate ? w.original.missingVnd / rate : 0);
    return { ...w, foreign: { amount, todayVnd: rate ? Math.round(amount * rate) : null } };
  });

  return (
    <WalletsClient
      initialWallets={withForeign}
      unassignedCount={unassignedCount.n}
    />
  );
}
