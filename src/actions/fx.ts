"use server";

import { auth } from "@/lib/auth";
import { CURRENCIES, isForeign } from "@/lib/currency";
import { getMarketPrices } from "@/lib/market-prices";

/** 1 đơn vị ngoại tệ = bao nhiêu đồng, null khi chưa lấy được */
export async function getFxRate(currency: string): Promise<number | null> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  if (!isForeign(currency) || !(CURRENCIES as readonly string[]).includes(currency)) return null;
  return (await getMarketPrices([`FX:${currency}`])).get(`FX:${currency}`)?.price ?? null;
}
