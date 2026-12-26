import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, FileUp, HandCoins, LineChart, ShieldCheck, Target, Wallet } from "lucide-react";
import { auth } from "@/lib/auth";

const FEATURES = [
  { icon: FileUp, title: "Nhập sao kê ngân hàng", text: "Đọc sao kê PDF, tự gợi ý danh mục và loại giao dịch trùng." },
  { icon: Wallet, title: "Ví, thẻ và ngân sách", text: "Theo dõi số dư từng ví, kỳ sao kê thẻ tín dụng và hạn mức từng danh mục." },
  { icon: HandCoins, title: "Sổ nợ", text: "Ghi ai nợ ai, trả từng phần, lịch trả và nhắc hạn." },
  { icon: LineChart, title: "Đầu tư và tài sản ròng", text: "Lãi lỗ từng khoản, gộp với tiền mặt và công nợ thành một con số." },
  { icon: Target, title: "Mục tiêu tiết kiệm", text: "Biết còn thiếu bao nhiêu và mỗi tháng cần để dành bao nhiêu." },
  { icon: ShieldCheck, title: "Riêng tư", text: "Chỉ email được cấp quyền mới vào được. Sao lưu toàn bộ dữ liệu bất cứ lúc nào." },
];

const SAMPLE = [
  ["🍜", "Ăn trưa", "−55.000 ₫"],
  ["💰", "Lương tháng", "+18.000.000 ₫"],
  ["🧾", "Tiền điện", "−420.000 ₫"],
];

export default async function HomePage() {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto max-w-5xl px-5 py-6 sm:py-8">
        <header className="flex items-center justify-between gap-3">
          <Image src="/logo-transparent.png" alt="OwnWallet" width={160} height={47} className="h-10 w-auto" priority />
          <Link href="/login" className="btn-secondary py-2 px-4 text-sm">Đăng nhập</Link>
        </header>

        <section className="grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-2">
          <div>
            <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-foreground text-balance">
              Biết tiền của bạn đang ở đâu
            </h1>
            <p className="mt-4 text-base text-muted-foreground max-w-prose">
              OwnWallet gom ví, thẻ, nợ, đầu tư và mục tiêu vào một sổ. Nhập sao kê, xem tháng này đã chi gì và còn được chi bao nhiêu.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link href="/login" className="btn-primary py-3 px-6 text-sm inline-flex items-center gap-2">
                Vào ví của tôi <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/demo" className="btn-secondary py-3 px-5 text-sm inline-flex items-center gap-2">
                Dùng thử không cần đăng nhập
              </Link>
            </div>
          </div>
          <div className="card p-5 shadow-lg" aria-label="Màn hình minh họa">
            <p className="text-xs text-muted-foreground">Số liệu minh họa</p>
            <p className="mt-1 text-3xl font-black tabular-nums text-foreground">42.350.000 ₫</p>
            <p className="text-sm text-emerald-700 font-semibold">+6.120.000 ₫ trong tháng</p>
            <ul className="mt-4 divide-y divide-border">
              {SAMPLE.map(([icon, name, amount]) => (
                <li key={name} className="flex items-center gap-3 py-2.5 text-sm">
                  <span aria-hidden="true" className="text-lg">{icon}</span>
                  <span className="flex-1 text-foreground">{name}</span>
                  <span className={`font-bold tabular-nums ${amount.startsWith("+") ? "text-emerald-700" : "text-rose-700"}`}>{amount}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="grid gap-x-8 gap-y-7 border-t border-border py-10 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title}>
              <f.icon size={20} className="text-primary" aria-hidden="true" />
              <h2 className="mt-2 text-sm font-bold text-foreground">{f.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
