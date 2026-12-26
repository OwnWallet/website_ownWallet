import { auth } from "@/lib/auth";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { parseShellPrefs } from "@/lib/shell-prefs";
import { PRIVACY_COOKIE } from "@/lib/privacy";
import { getWallets } from "@/actions/wallets";
import { getDueSubscriptionBadgeCount } from "@/actions/subscriptions";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const email = session.user.email ?? "";
  const initials = email.slice(0, 2).toUpperCase();

  let wallets: any[] = [];
  const [walletsResult, dueSubscriptions] = await Promise.all([
    getWallets().catch((err) => {
      console.error("Failed to fetch wallets in layout:", err);
      return [] as any[];
    }),
    // Tự bắt lỗi bên trong → 0, không làm vỡ layout
    getDueSubscriptionBadgeCount(),
  ]);
  wallets = walletsResult;
  const navBadges: Record<string, number> = dueSubscriptions > 0 ? { "/income": dueSubscriptions } : {};

  // Đọc từ cookie để HTML đầu tiên đã đúng bố cục, không nhảy khung sau khi hydrate
  const cookieStore = await cookies();
  const shellPrefs = parseShellPrefs((name) => cookieStore.get(name)?.value);

  return (
    <AppShell email={email} initials={initials} wallets={wallets} navBadges={navBadges} initialPrefs={shellPrefs} initialPrivacy={cookieStore.get(PRIVACY_COOKIE)?.value === "1"}>
      {children}
    </AppShell>
  );
}

