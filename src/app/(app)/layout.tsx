import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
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
  const navBadges: Record<string, number> = dueSubscriptions > 0 ? { "/subscriptions": dueSubscriptions } : {};

  return (
    <AppShell email={email} initials={initials} wallets={wallets} navBadges={navBadges}>
      {children}
    </AppShell>
  );
}

