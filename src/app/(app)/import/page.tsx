import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import type { Metadata } from "next";
import ImportUploadClient from "./ImportUploadClient";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { serializeData } from "@/lib/utils";
import { getSystemSetting } from "@/lib/system-settings";
import { FileUp } from "lucide-react";
import { DEFAULT_GEMINI_MODEL, LOCAL_PARSER_MODEL } from "@/lib/ai/models";
import { collectRecentTags } from "@/lib/constants";

/** Số giao dịch gần nhất dùng để gợi ý "Tag bạn hay dùng" */
const RECENT_TAG_SOURCE_LIMIT = 300;

export const metadata: Metadata = {
  title: pageTitle("/import"),
  description:
    "Upload sao kê ngân hàng / thẻ tín dụng (PDF) hoặc bảng Excel/CSV để tự động phân tích và nhập giao dịch vào OwnWallet.",
};

export default async function ImportPage() {
  const session = await auth();
  let wallets: any[] = [];
  let categories: any[] = [];
  // Mặc định đọc tự động không cần AI; Gemini chỉ là tùy chọn khi đã cấu hình API key
  let aiModel = DEFAULT_GEMINI_MODEL;
  let aiAvailable = false;
  let recentTags: string[] = [];

  if (session?.user?.id) {
    try {
      const [rawWallets, rawCategories, settingModel, apiKey, recentNotes] = await Promise.all([
        db.orm.public.Wallet
          .where((w) => w.userId.eq(session.user.id))
          .orderBy((w) => w.createdAt.asc())
          .all(),
        db.orm.public.Category
          .where((c) => c.userId.eq(session.user.id))
          .orderBy((c) => c.name.asc())
          .all(),
        getSystemSetting("GEMINI_MODEL", process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL),
        getSystemSetting("GEMINI_API_KEY", process.env.GEMINI_API_KEY || ""),
        db.orm.public.Transaction
          .select("note")
          .where({ userId: session.user.id })
          .orderBy((t: any) => t.recordedAt.desc())
          .limit(RECENT_TAG_SOURCE_LIMIT)
          .all(),
      ]);
      recentTags = collectRecentTags((recentNotes as { note: string | null }[]).map((r) => r.note));
      wallets = serializeData(rawWallets);
      categories = serializeData(rawCategories);
      aiModel = settingModel.trim() || DEFAULT_GEMINI_MODEL;
      aiAvailable = apiKey.trim().length > 10;
    } catch (err) {
      console.error("Failed to load wallets or categories for import:", err);
    }
  }

  return (
    <div className="animate-fade-in space-y-6 min-w-0">
      {/* Page Header */}
      <PageHeader
        icon={FileUp}
        title={pageTitle("/import")}
        subtitle={<>Tự động trích xuất giao dịch từ sao kê ngân hàng hoặc bảng tính Excel/CSV</>}
        iconClassName="bg-gradient-to-br from-amber-500 to-orange-600"
      />

      <ImportUploadClient
        wallets={wallets}
        categories={categories}
        defaultModel={LOCAL_PARSER_MODEL}
        aiModel={aiModel}
        aiAvailable={aiAvailable}
        recentTags={recentTags}
      />
    </div>
  );
}
