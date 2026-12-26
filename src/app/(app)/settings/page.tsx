import { PageHeader } from "@/components/layout/PageHeader";
import { pageTitle } from "@/lib/navigation";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { DEFAULT_USD_TO_VND } from "@/lib/subscriptions";
import { listTags } from "@/lib/tags-db";
import { serializeData } from "@/lib/utils";
import { redirect } from "next/navigation";
import { SettingsClient } from "./settings-client";
import { Settings } from "lucide-react";

import { getAiConfig } from "@/actions/settings";
import { getIntegrationsData } from "@/actions/integrations";



export const metadata = { title: pageTitle("/settings") };

export default async function SettingsPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  try {
    const [user, categories, aiConfig, tags, integrations] = await Promise.all([
      db.orm.public.User
        .select("id", "name", "email", "timezone", "createdAt", "usdToVndRate")
        .where({ id: session.user.id })
        .first(),
      db.orm.public.Category
        .where({ userId: session.user.id })
        .orderBy((c) => c.name.asc())
        .all(),
      getAiConfig(),
      listTags(session.user.id),
      getIntegrationsData(),
    ]);

    if (!user) {
      return <div className="p-8 text-center text-muted">Không tìm thấy người dùng</div>;
    }

    const safeUser = user as any;

    return (
      <div className="space-y-6 animate-fade-in w-full">
        <PageHeader
        icon={Settings}
        title={pageTitle("/settings")}
        subtitle={<>Quản lý tài khoản, danh mục chi tiêu và cấu hình hệ thống</>}
        iconClassName="bg-gradient-to-br from-slate-600 to-slate-800"
      />

        <SettingsClient
          user={serializeData(safeUser)}
          categories={serializeData(categories)}
          tags={tags}
          usdToVndRate={Number(safeUser.usdToVndRate) || DEFAULT_USD_TO_VND}
          initialAiConfig={aiConfig}
          initialIntegrations={integrations}
          canSetPassword={Boolean((session as { recentGoogleAuth?: boolean }).recentGoogleAuth)}
        />
      </div>
    );
  } catch (error) {
    console.error(error);
    return (
      <div className="card text-center text-danger py-12">
        <p>Đã xảy ra lỗi khi tải cài đặt.</p>
      </div>
    );
  }
}
