"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { restoreBackup } from "@/lib/backup";
import { safeErrorMessage } from "@/lib/optimistic-update";

const MAX_BACKUP_CHARS = 9_000_000;

export async function restoreFromBackup(json: string): Promise<{ error: string } | { counts: Record<string, number> }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  if (typeof json !== "string" || json.length > MAX_BACKUP_CHARS) return { error: "File sao lưu quá lớn" };
  try {
    const counts = await restoreBackup(session.user.id, json);
    revalidatePath("/", "layout");
    return { counts };
  } catch (err) {
    return { error: safeErrorMessage(err, "Không thể khôi phục. Không có gì bị thay đổi.") };
  }
}
