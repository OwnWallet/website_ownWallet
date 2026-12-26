import Link from "next/link";
import { redirect } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { auth } from "@/lib/auth";
import { pageTitle } from "@/lib/navigation";
import { getSystemSetting } from "@/lib/system-settings";
import { AssistantChat } from "./assistant-chat";

export const metadata = { title: pageTitle("/assistant"), description: "Hỏi về thu chi, số dư, ngân sách của bạn" };

export default async function AssistantPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const ready = Boolean((await getSystemSetting("GEMINI_API_KEY")).trim());
  return (
    <div className="space-y-6 animate-fade-in w-full pb-12">
      <PageHeader icon={MessageCircle} title={pageTitle("/assistant")} subtitle="Hỏi về thu chi, số dư, ngân sách. Trợ lý chỉ xem, không sửa dữ liệu." />
      {ready ? (
        <AssistantChat />
      ) : (
        <div className="card space-y-3 text-sm">
          <p>Trợ lý dùng Google Gemini và chưa có API key.</p>
          <Link href="/settings" className="btn-primary inline-flex px-4 py-2 text-sm">Thêm khóa trong Cài đặt</Link>
        </div>
      )}
    </div>
  );
}
