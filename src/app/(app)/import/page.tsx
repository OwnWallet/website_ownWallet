import type { Metadata } from "next";
import ImportUploadClient from "./ImportUploadClient";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { serializeData } from "@/lib/utils";
import { getSystemSetting } from "@/lib/system-settings";
import { Sparkles } from "lucide-react";
import { DEFAULT_GEMINI_MODEL, LOCAL_PARSER_MODEL } from "@/lib/ai/models";

export const metadata: Metadata = {
  title: "Import",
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

  if (session?.user?.id) {
    try {
      const [rawWallets, rawCategories, settingModel, apiKey] = await Promise.all([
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
      ]);
      wallets = serializeData(rawWallets);
      categories = serializeData(rawCategories);
      aiModel = settingModel.trim() || DEFAULT_GEMINI_MODEL;
      aiAvailable = apiKey.trim().length > 10;
    } catch (err) {
      console.error("Failed to load wallets or categories for import:", err);
    }
  }

  return (
    <div className="animate-fade-in space-y-6 max-w-5xl mx-auto">
      {/* Page Header */}
      <div className="page-header">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shadow-sm">
              <Sparkles size={20} />
            </div>
            <div>
              <h1 className="page-header-title">Import Giao Dịch</h1>
              <p className="page-header-subtitle">
                Tự động trích xuất giao dịch từ sao kê ngân hàng hoặc bảng tính Excel/CSV
              </p>
            </div>
          </div>
        </div>
      </div>

      <ImportUploadClient
        wallets={wallets}
        categories={categories}
        defaultModel={LOCAL_PARSER_MODEL}
        aiModel={aiModel}
        aiAvailable={aiAvailable}
      />
    </div>
  );
}
