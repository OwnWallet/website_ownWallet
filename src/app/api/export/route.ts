import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { getWallets } from "@/actions/wallets";
import { auth } from "@/lib/auth";
import { parseTransactionNote } from "@/lib/constants";
import { db } from "@/lib/db";
import { isRealFlow } from "@/lib/finance";
import { addMoney, subMoney } from "@/lib/money";
import { rateLimit } from "@/lib/rate-limit";
import { applyWalletScope } from "@/lib/tx-aggregates";
import { formatDate, formatDateTime, getFilterDateRange, getVNDateParts, toInstant } from "@/lib/utils";

export const runtime = "nodejs";

type Row = Record<string, string | number>;

/** Xuất Excel nhiều sheet: giao dịch và tổng hợp theo kỳ đang xem, cùng số liệu hiện tại của ví, nợ, mục tiêu, đầu tư, gói đăng ký */
export async function GET(request: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
  if (!rateLimit(`export:${userId}`, 20, 10 * 60 * 1000).ok) {
    return NextResponse.json({ error: "Bạn tải quá nhiều lần. Thử lại sau ít phút." }, { status: 429 });
  }

  const params = request.nextUrl.searchParams;
  const wallet = params.get("wallet") || "ALL";
  const range = getFilterDateRange(params.get("month") ?? "", params.get("year") ?? "");
  const [txs, wallets, debts, goals, investments, subs] = (await Promise.all([
    applyWalletScope(
      db.orm.public.Transaction
        .select("id", "recordedAt", "type", "amount", "note", "categoryId", "walletId")
        .where((t) => t.userId.eq(userId))
        .where((t) => t.recordedAt.gte(toInstant(range.from)))
        .where((t) => t.recordedAt.lte(toInstant(range.to))),
      wallet
    )
      .include("category", (c: any) => c)
      .orderBy((t: any) => t.recordedAt.desc())
      .all(),
    getWallets(),
    db.orm.public.Debt.where({ userId }).orderBy((d) => d.createdAt.desc()).all(),
    db.orm.public.Goal.where({ userId }).orderBy((g) => g.createdAt.desc()).all(),
    db.orm.public.Investment.where({ userId }).orderBy((i) => i.createdAt.desc()).all(),
    db.orm.public.Subscription.where({ userId }).orderBy((s) => s.nextBillingDate.asc()).all(),
  ])) as any[][];
  const walletNames = new Map(wallets.map((w) => [w.id, w.name as string]));

  const byCategory = new Map<string, Row>();
  const byMonth = new Map<string, { income: number; expense: number }>();
  for (const t of txs) {
    // Cùng quy tắc với trang Báo cáo: chỉ tính thu chi thật
    if (!isRealFlow(t, t.category?.type, { includeTransfers: wallet !== "ALL" })) continue;
    const kind = t.type === "INCOME" ? "Thu nhập" : "Chi tiêu";
    const name = t.category?.name ?? "Khác";
    const key = `${kind}|${name}`;
    const row = byCategory.get(key) ?? { "Loại": kind, "Danh mục": name, "Số giao dịch": 0, "Tổng (VND)": 0 };
    row["Số giao dịch"] = Number(row["Số giao dịch"]) + 1;
    row["Tổng (VND)"] = addMoney(row["Tổng (VND)"], t.amount);
    byCategory.set(key, row);

    const { year, month } = getVNDateParts(t.recordedAt);
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    const m = byMonth.get(monthKey) ?? { income: 0, expense: 0 };
    if (t.type === "INCOME") m.income = addMoney(m.income, t.amount);
    else m.expense = addMoney(m.expense, t.amount);
    byMonth.set(monthKey, m);
  }

  const sheets: [string, Row[]][] = [
    ["Giao dịch", txs.map((t) => {
      const { tag, description } = parseTransactionNote(t.note, t.category?.name);
      return {
        "Thời gian": formatDateTime(t.recordedAt),
        "Loại": t.type === "INCOME" ? "Thu nhập" : "Chi tiêu",
        "Số tiền (VND)": Number(t.amount),
        "Danh mục": t.category?.name ?? "",
        "Tag": tag ?? "",
        "Ví": (t.walletId && walletNames.get(t.walletId)) || "Chưa gán ví",
        "Ghi chú": description ?? "",
      };
    })],
    ["Theo danh mục", [...byCategory.values()].sort((a, b) => Number(b["Tổng (VND)"]) - Number(a["Tổng (VND)"]))],
    ["Theo tháng", [...byMonth].sort(([a], [b]) => a.localeCompare(b)).map(([month, m]) => ({
      "Tháng": month, "Thu (VND)": m.income, "Chi (VND)": m.expense, "Còn lại (VND)": subMoney(m.income, m.expense),
    }))],
    ["Ví", wallets.map((w) => ({
      "Tên": w.name, "Ngân hàng": w.bankName ?? "", "Số tài khoản": w.accountNumber ?? "",
      "Loại": w.type === "CREDIT" ? "Thẻ tín dụng" : w.type === "CASH" ? "Tiền mặt" : "Ngân hàng",
      "Số dư hiện tại (VND)": Number(w.currentBalance ?? w.balance ?? 0),
    }))],
    ["Sổ nợ", debts.map((d) => ({
      "Người": d.person, "Chiều": d.direction === "OWE" ? "Tôi nợ" : "Nợ tôi", "Số tiền (VND)": Number(d.amount),
      "Đã trả (VND)": Number(d.paidAmount), "Còn lại (VND)": subMoney(d.amount, d.paidAmount), "Hạn": d.dueDate ? formatDate(d.dueDate) : "",
    }))],
    ["Mục tiêu", goals.map((g) => ({
      "Tên": g.name, "Mục tiêu (VND)": Number(g.targetAmount), "Đã có (VND)": Number(g.savedAmount), "Hạn": g.deadline ? formatDate(g.deadline) : "",
    }))],
    ["Đầu tư", investments.map((i) => ({
      "Tên": i.name, "Mã": i.ticker ?? "", "Loại": i.assetType ?? "", "Số lượng": Number(i.quantity),
      "Giá vốn": Number(i.buyPrice), "Giá hiện tại": i.currentPrice === null ? "" : Number(i.currentPrice),
    }))],
    ["Gói đăng ký", subs.map((s) => ({
      "Tên": s.name, "Giá": Number(s.amount), "Tiền tệ": s.currency, "Kỳ tới": formatDate(s.nextBillingDate), "Trạng thái": s.status,
    }))],
  ];

  const book = XLSX.utils.book_new();
  for (const [name, rows] of sheets) {
    const sheet = rows.length ? XLSX.utils.json_to_sheet(rows) : XLSX.utils.aoa_to_sheet([["Không có dữ liệu"]]);
    if (rows.length) {
      sheet["!cols"] = Object.keys(rows[0]).map((k) => ({
        wch: Math.min(50, Math.max(k.length, ...rows.slice(0, 200).map((r) => String(r[k]).length)) + 2),
      }));
    }
    XLSX.utils.book_append_sheet(book, sheet, name);
  }
  const body = XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const period = range.month === "ALL" ? `nam-${range.year}` : `${range.year}-${String(range.month).padStart(2, "0")}`;
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="ownwallet-${period}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
