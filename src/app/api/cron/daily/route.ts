import { createHash, timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { purgeOldCodes, runDailyJobs } from "@/lib/daily-jobs";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 60;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Vercel Cron gọi mỗi ngày (vercel.json) kèm Authorization: Bearer CRON_SECRET. Chưa đặt CRON_SECRET thì route luôn từ chối. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  const given = req.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const users = (await db.orm.public.User.select("id").all()) as { id: string }[];
  const total = { users: users.length, posted: 0, failed: 0, errors: [] as string[] };
  for (const { id } of users) {
    const res = await runDailyJobs(id);
    total.posted += res.posted;
    total.failed += res.failed;
    total.errors.push(...res.errors);
  }
  await purgeOldCodes().catch((err) => console.error("[cron] codes:", (err as Error)?.message));
  return NextResponse.json(total, { status: total.errors.length > 0 ? 500 : 200 });
}
