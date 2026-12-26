"use server";

import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { toInstant, toDate, serializeData, formatCurrency, formatMetric, getVNDateParts } from "@/lib/utils";
import { isRealFlow, sumIncomeExpense } from "@/lib/finance";
import { getWallets } from "@/actions/wallets";
import { getAutoRolloverBudgets } from "@/lib/budget-rollover";
import { getCreditDebt, getWalletKind } from "@/lib/credit-card";
import { addMoney, subMoney, sumMoney } from "@/lib/money";

async function getUserId(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Unauthorized");
  return session.user.id;
}

export interface WalletCashItem {
  id: string;
  name: string;
  bankName: string | null;
  accountNumber: string | null;
  balance: number;
  color: string;
  icon: string;
  tier: "INSTANT" | "SAVINGS";
  percentOfTotal: number;
}

export interface CashFlowData {
  success: boolean;
  // Vị thế tiền mặt & Thanh khoản tức thời
  totalLiquidCash: number;
  totalSavingsAndEmergency: number;
  totalReceivables: number; // Người khác nợ mình
  totalPayables: number;    // Mình nợ người khác
  netAvailableCash: number; // Tiền mặt thực tế khả dụng sau khi bù trừ nợ

  // Runway & Tốc độ tiêu tiền
  monthlyBurnRate: number;  // Chi tiêu TB mỗi tháng
  averageMonthlyIncome: number; // Thu nhập TB mỗi tháng
  netMonthlyCashFlow: number;   // Dòng tiền ròng mỗi tháng (Inflow - Outflow)
  runwayMonths: number;     // Số tháng sống sót bằng tiền mặt hiện có
  runwayStatus: {
    level: "CRITICAL" | "WARNING" | "STANDARD" | "SECURE" | "EXCELLENT";
    label: string;
    color: string;
    desc: string;
  };

  // Cam kết dòng tiền & Dòng tiền tự do (Free Cash Flow)
  fixedMonthlyCommitments: number; // Ngân sách thiết yếu + Nợ đến hạn
  monthlyFreeCashFlow: number;     // Dòng tiền tự do để tái đầu tư / tích lũy
  fcfMargin: number;               // % Dòng tiền tự do trên thu nhập

  // Cấu trúc phân bổ dòng tiền
  liquidityTiers: {
    tier1Instant: number;    // Tiền mặt & tài khoản thanh toán tức thời
    tier2Savings: number;    // Tiền gửi tiết kiệm & quỹ khẩn cấp
    tier3Receivables: number;// Khoản cho vay sắp thu hồi
    tier4Investments: number;// Danh mục đầu tư sinh lời
    totalWealth: number;
  };

  // Chi tiết từng ví & tài khoản
  wallets: WalletCashItem[];

  // Khoản phải thu & phải trả nổi bật
  topReceivables: { id: string; person: string; amount: number; remain: number; dueDate: string | null }[];
  topPayables: { id: string; person: string; amount: number; remain: number; dueDate: string | null }[];

  // Đầu tư & Mục tiêu
  totalInvestments: number;
  totalGoalsSaved: number;

  // Gợi ý thông minh cải thiện dòng tiền
  insights: { title: string; desc: string; type: "tip" | "warning" | "success" }[];
}

/**
 * Lấy dữ liệu toàn diện về DÒNG TIỀN HIỆN CÓ:
 * Nắm bắt chính xác hiện có bao nhiêu tiền mặt, tiền nằm ở đâu,
 * sức chịu đựng (Runway), cam kết định kỳ và dòng tiền tự do.
 */
export async function getCashFlowData(): Promise<CashFlowData> {
  const userId = await getUserId();
  const now = new Date();

  // Mốc 90 ngày gần nhất để tính TB chi tiêu & thu nhập
  const ninetyDaysAgo = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const ninetyDaysInstant = toInstant(ninetyDaysAgo);

  const [wallets, debts, investments, goals, recentTransactions, budgets, categories, firstTransaction, deposits] = await Promise.all([
    // Tất cả ví kèm số dư lũy kế thực tế (T9 + T10 + ...)
    getWallets(),

    // Tất cả khoản nợ
    db.orm.public.Debt.where((d) => d.userId.eq(userId)).all(),

    // Danh mục đầu tư
    db.orm.public.Investment.where((i) => i.userId.eq(userId)).all(),

    // Mục tiêu tích lũy
    db.orm.public.Goal.where((g) => g.userId.eq(userId)).all(),

    // Giao dịch 90 ngày gần đây (chỉ cần amount và type để tính burn rate)
    db.orm.public.Transaction
      .select("amount", "type", "note", "categoryId")
      .where((t) => t.userId.eq(userId))
      .where((t) => t.recordedAt.gte(ninetyDaysInstant))
      .all(),

    // Ngân sách tháng hiện tại (kèm cộng dồn tự động từ tháng trước)
    getAutoRolloverBudgets(userId, getVNDateParts(now).month, getVNDateParts(now).year),

    db.orm.public.Category.select("id", "type").where({ userId }).all(),

    // Giao dịch đầu tiên: biết người dùng đã có bao nhiêu ngày dữ liệu
    db.orm.public.Transaction.select("recordedAt").where({ userId }).orderBy((t) => t.recordedAt.asc()).first(),

    // Sổ tiết kiệm có kỳ hạn đang gửi
    db.orm.public.TermDeposit.select("principal").where({ userId, status: "ACTIVE" }).all(),
  ]);
  const totalDeposits = sumMoney((deposits as any[]).map((d) => Number(d.principal)));

  // 1. Phân loại ví tiền & Tính tổng tiền mặt
  let instantCash = 0;
  let savingsCash = 0;

  // Thẻ tín dụng không phải tiền mặt: dư nợ thẻ được tính vào khoản phải trả bên dưới.
  const creditCards = (wallets as any[]).filter((w) => getWalletKind(w) === "CREDIT");
  const rawWallets = (wallets as any[]).filter((w) => getWalletKind(w) !== "CREDIT").map((w) => {
    const bal = Number(w.currentBalance ?? w.balance ?? 0);
    const nameLower = (w.name || "").toLowerCase();
    const isSavings =
      nameLower.includes("tiết kiệm") ||
      nameLower.includes("dự phòng") ||
      nameLower.includes("saving") ||
      nameLower.includes("khẩn cấp");

    // Cộng cả số dư âm để tổng tiền khớp chính xác với tổng trên /wallets (BANK + CASH)
    if (isSavings) {
      savingsCash = addMoney(savingsCash, bal);
    } else {
      instantCash = addMoney(instantCash, bal);
    }

    return {
      id: w.id,
      name: w.name,
      bankName: w.bankName ?? null,
      accountNumber: w.accountNumber ?? null,
      balance: bal,
      color: w.color || "#7c3aed",
      icon: w.icon || "Landmark",
      tier: (isSavings ? "SAVINGS" : "INSTANT") as "INSTANT" | "SAVINGS",
      percentOfTotal: 0,
    };
  });

  const totalLiquidCash = instantCash;
  const totalSavingsAndEmergency = savingsCash;
  const totalAllCash = addMoney(totalLiquidCash, totalSavingsAndEmergency);

  // Tỷ trọng chỉ tính trên các ví có số dư dương (không vẽ thanh độ rộng âm / vượt 100%)
  const positiveCashTotal = sumMoney(rawWallets.map((w) => Math.max(0, w.balance)));
  const processedWallets: WalletCashItem[] = rawWallets.map((w) => ({
    ...w,
    percentOfTotal: positiveCashTotal > 0 ? (Math.max(0, w.balance) / positiveCashTotal) * 100 : 0,
  })).sort((a, b) => b.balance - a.balance);

  // 2. Tính toán Nợ & Cho vay (Receivables vs Payables)
  let totalReceivables = 0;
  let totalPayables = 0;
  const topReceivables: any[] = [];
  const topPayables: any[] = [];

  for (const d of debts as any[]) {
    const amount = Number(d.amount);
    const paid = Number(d.paidAmount ?? 0);
    const remain = Math.max(0, subMoney(amount, paid));

    if (d.status !== "PAID" && remain > 0) {
      if (d.direction === "OWED") {
        totalReceivables = addMoney(totalReceivables, remain);
        topReceivables.push({
          id: d.id,
          person: d.person,
          amount,
          remain,
          dueDate: d.dueDate ? toDate(d.dueDate).toISOString() : null,
        });
      } else {
        totalPayables = addMoney(totalPayables, remain);
        topPayables.push({
          id: d.id,
          person: d.person,
          amount,
          remain,
          dueDate: d.dueDate ? toDate(d.dueDate).toISOString() : null,
        });
      }
    }
  }

  for (const c of creditCards) {
    const remain = getCreditDebt(Number(c.currentBalance ?? c.balance ?? 0));
    if (remain <= 0) continue;
    totalPayables = addMoney(totalPayables, remain);
    topPayables.push({
      id: c.id,
      person: `Thẻ tín dụng ${c.name}`,
      amount: remain,
      remain,
      dueDate: c.credit?.statement?.remainingDue > 0 ? c.credit.statement.dueDate : null,
    });
  }

  topReceivables.sort((a, b) => b.remain - a.remain);
  topPayables.sort((a, b) => b.remain - a.remain);

  // 3. Tính Giá trị Đầu tư
  const totalInvestments = (investments as any[]).reduce((sum, inv) => {
    const price = inv.currentPrice ?? inv.buyPrice ?? 0;
    return addMoney(sum, Number(price) * Number(inv.quantity));
  }, 0);

  // 4. Mục tiêu tích lũy
  const totalGoalsSaved = (goals as any[]).reduce(
    (sum, g) => addMoney(sum, g.savedAmount ?? 0),
    0
  );

  // 5. Tính Burn Rate & Thu nhập TB hàng tháng từ 90 ngày gần nhất
  // Chỉ thu/chi thật: bỏ chuyển khoản nội bộ, nạp mục tiêu, mua bán đầu tư, gốc vay – cho vay
  const categoryTypes = new Map((categories as any[]).map((c) => [c.id, c.type as string]));
  const { income: total90dIncome, expense: total90dExpense } = sumIncomeExpense(
    (recentTransactions as any[]).filter((t) => isRealFlow(t, categoryTypes.get(t.categoryId)))
  );

  // Chia 3 tháng (nếu chưa đủ 90 ngày thì tối thiểu tính 1 tháng)
  const daysOfData = firstTransaction
    ? (now.getTime() - toDate((firstTransaction as any).recordedAt).getTime()) / (24 * 60 * 60 * 1000)
    : 0;
  const monthsOfData = Math.min(3, Math.max(1, daysOfData / 30));
  const averageMonthlyIncome = total90dIncome / monthsOfData;
  let monthlyBurnRate = total90dExpense / monthsOfData;

  const totalMonthlyBudget = budgets.totalEffectiveLimit;

  if (monthlyBurnRate <= 0 && totalMonthlyBudget > 0) {
    monthlyBurnRate = totalMonthlyBudget;
  }

  const netMonthlyCashFlow = averageMonthlyIncome - monthlyBurnRate;

  // 6. Cash Runway (Số tháng tồn tại bằng tiền mặt)
  // Tiền âm không thể "tiêu" thêm → runway không âm
  const availableCashForRunway = Math.max(0, totalAllCash);
  let runwayMonths = 0;
  if (monthlyBurnRate > 0) {
    runwayMonths = availableCashForRunway / monthlyBurnRate;
  } else if (availableCashForRunway > 0) {
    runwayMonths = 99; // Không có chi tiêu
  }

  let runwayStatus: CashFlowData["runwayStatus"];
  if (runwayMonths < 1) {
    runwayStatus = {
      level: "CRITICAL",
      label: "Báo động đỏ (< 1 tháng)",
      color: "#ef4444",
      desc: "Tiền mặt hiện có chỉ đủ chi tiêu dưới 1 tháng. Bạn đang ở vùng rủi ro thanh khoản cao!",
    };
  } else if (runwayMonths < 3) {
    runwayStatus = {
      level: "WARNING",
      label: "Cảnh báo (1 - 3 tháng)",
      color: "#f59e0b",
      desc: "Đệm tiền mặt tương đối mỏng. Cần hạn chế mua sắm tùy ý và ưu tiên bổ sung quỹ dự phòng.",
    };
  } else if (runwayMonths < 6) {
    runwayStatus = {
      level: "STANDARD",
      label: "Cơ bản (3 - 6 tháng)",
      color: "#3b82f6",
      desc: "Đạt chuẩn đệm thanh khoản sinh tồn cơ bản. Đủ khả năng vượt qua sự cố tài chính đột xuất.",
    };
  } else if (runwayMonths < 12) {
    runwayStatus = {
      level: "SECURE",
      label: "An toàn (6 - 12 tháng)",
      color: "#10b981",
      desc: "Dòng tiền rất vững chãi. Bạn hoàn toàn có thể yên tâm sinh sống trong nửa năm tới.",
    };
  } else {
    runwayStatus = {
      level: "EXCELLENT",
      label: "Độc lập tài chính (> 12 tháng)",
      color: "#8b5cf6",
      desc: "Sức mạnh tiền mặt tuyệt vời! Tiền nhàn rỗi dồi dào, sẵn sàng cho các cơ hội đầu tư dài hạn.",
    };
  }

  // 7. Cam kết dòng tiền & Dòng tiền tự do
  const fixedMonthlyCommitments = totalMonthlyBudget > 0 ? totalMonthlyBudget : monthlyBurnRate;
  const monthlyFreeCashFlow = Math.max(0, averageMonthlyIncome - fixedMonthlyCommitments);
  const fcfMargin =
    averageMonthlyIncome > 0
      ? (monthlyFreeCashFlow / averageMonthlyIncome) * 100
      : 0;

  // 8. Vị thế tiền mặt ròng
  const netAvailableCash = subMoney(addMoney(totalAllCash, totalReceivables), totalPayables);

  // 9. Cấu trúc thanh khoản
  const totalWealth =
    sumMoney([totalLiquidCash, totalSavingsAndEmergency, totalGoalsSaved, totalDeposits, totalReceivables, totalInvestments]);

  // 10. Gợi ý hành động thực tế
  const insights: CashFlowData["insights"] = [];

  if (runwayMonths < 3) {
    insights.push({
      title: "Ưu tiên xây dựng đệm tiền mặt khẩn cấp",
      desc: `Runway hiện tại là ${formatMetric(runwayMonths)} tháng. Hãy tích lũy ít nhất 3 tháng chi phí (${formatCurrency(monthlyBurnRate * 3)}) vào ví tiết kiệm trước khi đầu tư rủi ro.`,
      type: "warning",
    });
  }

  if (totalReceivables > totalLiquidCash * 0.3 && totalReceivables > 0) {
    insights.push({
      title: "Đẩy nhanh tiến độ thu hồi các khoản cho vay",
      desc: `Người khác đang mượn bạn ${formatCurrency(totalReceivables)} (chiếm ${formatMetric(totalAllCash > 0 ? (totalReceivables / totalAllCash) * 100 : 0)}% lượng tiền mặt). Thu hồi sớm sẽ giúp tăng mạnh tính thanh khoản.`,
      type: "tip",
    });
  }

  if (totalPayables > 0 && totalPayables > totalLiquidCash * 0.5) {
    insights.push({
      title: "Áp lực nghĩa vụ trả nợ đáng chú ý",
      desc: `Bạn đang có ${formatCurrency(totalPayables)} nợ cần thanh toán. Hãy lập kế hoạch trả nợ định kỳ để tránh áp lực lãi suất phát sinh.`,
      type: "warning",
    });
  }

  if (monthlyFreeCashFlow > 0) {
    insights.push({
      title: "Dòng tiền tự do dương (Free Cash Flow)",
      desc: `Mỗi tháng bạn dôi dư khoảng ${formatCurrency(monthlyFreeCashFlow)} (${formatMetric(fcfMargin)}% thu nhập). Đây là nguồn vốn vàng để đầu tư sinh lời hoặc gia tăng tài sản.`,
      type: "success",
    });
  }

  if (instantCash > monthlyBurnRate * 6 && monthlyBurnRate > 0) {
    insights.push({
      title: "Tối ưu hóa số dư tiền nhàn rỗi",
      desc: `Ví tiền mặt & tài khoản thanh toán đang giữ ${formatCurrency(instantCash)} (vượt quá 6 tháng chi tiêu). Bạn có thể chuyển bớt vào tiền gửi có kỳ hạn hoặc kênh đầu tư để tránh lạm phát.`,
      type: "tip",
    });
  }

  return serializeData({
    success: true,
    totalLiquidCash,
    totalSavingsAndEmergency,
    totalReceivables,
    totalPayables,
    netAvailableCash,
    monthlyBurnRate,
    averageMonthlyIncome,
    netMonthlyCashFlow,
    runwayMonths,
    runwayStatus,
    fixedMonthlyCommitments,
    monthlyFreeCashFlow,
    fcfMargin,
    liquidityTiers: {
      tier1Instant: totalLiquidCash,
      // Tiền nạp mục tiêu đã trừ khỏi ví nhưng vẫn là tài sản của người dùng
      tier2Savings: sumMoney([totalSavingsAndEmergency, totalGoalsSaved, totalDeposits]),
      tier3Receivables: totalReceivables,
      tier4Investments: totalInvestments,
      totalWealth,
    },
    wallets: processedWallets,
    topReceivables,
    topPayables,
    totalInvestments,
    totalGoalsSaved,
    insights,
  });
}

// Giữ lại alias để tương thích nếu nơi nào gọi getIncomePageData
export async function getIncomePageData() {
  return getCashFlowData();
}
