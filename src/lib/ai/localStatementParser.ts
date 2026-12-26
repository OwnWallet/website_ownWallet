/**
 * localStatementParser.ts
 * Bộ phân tích sao kê ngân hàng PDF (TPBank, Techcombank & phổ thông) và bảng tính Excel/CSV hoàn toàn nội bộ (Offline / 0 AI dependency).
 * Sử dụng tọa độ bảng (X, Y) kết hợp giải mã ToUnicode CMap và bộ từ điển phân loại danh mục tiếng Việt có dấu / không dấu.
 */

import * as XLSX from "xlsx";
import { parseAmountString, type ParsedAmount } from "@/lib/money";
import {
  extractPositionedItemsFromPdfBuffer,
  extractTextFromPdfBuffer,
  type PdfPositionedItem,
} from "@/lib/ai/pdfTextExtractor";
import { ParsedTransactionSchema, type ParsedTransaction } from "@/schemas/ai-import";
import { suggestStatementTag } from "@/lib/constants";
import { PREVIEW_ROWS, headerSignature, type ColumnMapping, type TablePreview } from "@/lib/ai/column-mapping";

export interface LocalParseResult {
  transactions: ParsedTransaction[];
  totalFound: number;
  skipped: number;
  detectedBank?: string;
  detectedAccountNumber?: string;
  /** Đối chiếu tổng Nợ/Có trích xuất được với dòng "Cộng doanh số / Total volume" in trên sao kê */
  statementCheck?: StatementCheck;
  /** Số dòng ở trang Phụ lục "Giao dịch Sinh lời tự động" (Techcombank) đã được bỏ qua có chủ đích */
  ignoredAppendixCount?: number;
}

export interface StatementCheck {
  openingBalance: number | null;
  endingBalance: number | null;
  /** Tổng Nợ / Có in trên sao kê (null nếu sao kê không có dòng tổng) */
  statementDebit: number | null;
  statementCredit: number | null;
  /** Tổng Nợ / Có của các dòng đã trích xuất */
  parsedDebit: number;
  parsedCredit: number;
  /** true khi tổng trích xuất khớp tổng in trên sao kê (sai số < 1 đồng) */
  isBalanced: boolean;
}

/**
 * Rút gọn tên ngân hàng đối tác trên sao kê ("NGAN HANG TMCP QUAN DOI (MB)" → "MB",
 * "TIEN PHONG HOI SO CHINH" → "TPBank"). Không nhận ra thì trả lại tên gốc đã gọn khoảng trắng.
 */
const BANK_SHORT_NAMES: [RegExp, string][] = [
  [/\bTPBANK\b|TIEN PHONG/, "TPBank"],
  [/\bTECHCOMBANK\b|\bTCB\b|KY THUONG/, "Techcombank"],
  [/\bVIETINBANK\b|CONG THUONG/, "VietinBank"],
  [/\bVIETCOMBANK\b|\bVCB\b|NGOAI THUONG/, "Vietcombank"],
  [/\bBIDV\b|DAU TU VA PHAT TRIEN/, "BIDV"],
  [/\bAGRIBANK\b|NONG NGHIEP/, "Agribank"],
  [/\(MB\)|\bMBBANK\b|\bMB BANK\b|QUAN DOI/, "MB"],
  [/\bVPBANK\b|VIET NAM THINH VUONG/, "VPBank"],
  [/\bACB\b|A CHAU/, "ACB"],
  [/\bSACOMBANK\b|SAI GON THUONG TIN/, "Sacombank"],
  [/\bVIB\b|NGAN HANG TMCP QUOC TE/, "VIB"],
  [/\bHDBANK\b|PHAT TRIEN (?:THANH PHO|TP)/, "HDBank"],
  [/\bSHB\b|SAI GON HA NOI/, "SHB"],
  [/\bOCB\b|PHUONG DONG/, "OCB"],
  [/\bMSB\b|HANG HAI/, "MSB"],
  [/\bSEABANK\b|DONG NAM A/, "SeABank"],
  [/\bCAKE\b/, "Cake"],
  [/\bTIMO\b/, "Timo"],
];

export function shortenBankName(raw: string): string {
  const compact = raw.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  // Bỏ dấu nhưng giữ dấu ngoặc để nhận "(MB)"
  const plain = compact.normalize("NFD").replace(/\p{Mn}/gu, "").replace(/đ/gi, "D").toUpperCase();
  for (const [re, short] of BANK_SHORT_NAMES) {
    if (re.test(plain)) return short;
  }
  return compact;
}

/**
 * Chuẩn hóa chuỗi tiếng Việt về chữ thường không dấu để so khớp từ khóa sao kê ngân hàng
 */
function normalizeVietnamese(str: string): string {
  return str
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

interface CategoryRule {
  canonicalName: string;
  aliases: string[];
  type: "EXPENSE" | "INCOME";
  keywords: string[];
}

const CATEGORY_RULES: CategoryRule[] = [
  {
    canonicalName: "Ăn uống",
    aliases: ["an uong", "food", "dining", "nha hang", "di cho", "cafe", "ca phe"],
    type: "EXPENSE",
    keywords: [
      "an sang",
      "an trua",
      "an toi",
      "an dem",
      "an vat",
      "banh cuon",
      "banh mi",
      "banh bao",
      "banh xeo",
      "xoi",
      "bun",
      "pho",
      "hu tieu",
      "mi cay",
      "mi quang",
      "com tam",
      "com trua",
      "com ga",
      "com van phong",
      "chao",
      "lau",
      "nuong",
      "bbq",
      "buffet",
      "ga ran",
      "jolibee",
      "jollibee",
      "kfc",
      "lotteria",
      "mcdonald",
      "pizza",
      "burger",
      "sushi",
      "kem",
      "tra sua",
      "cafe",
      "ca phe",
      "coffee",
      "highlands",
      "phuc long",
      "starbucks",
      "the coffee house",
      "katinat",
      "phe la",
      "mixue",
      "gong cha",
      "koi the",
      "mua toi",
      "hanh tim",
      "mua rau",
      "mua thit",
      "mua ca",
      "mua trai cay",
      "hoa qua",
      "di cho",
      "sieu thi",
      "bach hoa xanh",
      "winmart",
      "coopmart",
      "big c",
      "aeon",
      "emart",
      "circle k",
      "gs25",
      "familymart",
      "7 eleven",
      "grabfood",
      "shopeefood",
      "befood",
      "nhau",
      "bia",
      "nuoc ngot",
    ],
  },
  {
    canonicalName: "Di chuyển",
    aliases: ["di chuyen", "giao thong", "xe co", "xang xe", "transport"],
    type: "EXPENSE",
    keywords: [
      "tien xang",
      "do xang",
      "petrolimex",
      "pvoil",
      "xang dau",
      "grab",
      "xanh sm",
      "gsm",
      "be car",
      "bebike",
      "mai linh",
      "vinasun",
      "taxi",
      "ve xe",
      "ve tau",
      "ve may bay",
      "vietjet",
      "vietnam airlines",
      "bamboo airways",
      "gui xe",
      "giu xe",
      "do xe",
      "tram thu phi",
      "vetc",
      "epass",
      "sua xe",
      "thay nhot",
      "bao duong xe",
      "rua xe",
      "grabcar",
      "grabbike",
    ],
  },
  {
    canonicalName: "Mua sắm",
    aliases: ["mua sam", "shopping", "quan ao", "thoi trang"],
    type: "EXPENSE",
    keywords: [
      "shopeepay",
      "nap vi shopeepay",
      "shopee",
      "lazada",
      "tiki",
      "tiktok shop",
      "tiktok",
      "mua sam",
      "quan ao",
      "ao quan",
      "giay dep",
      "tui xach",
      "my pham",
      "son moi",
      "nuoc hoa",
      "skincare",
      "hasaki",
      "guardian",
      "watsons",
      "uniqlo",
      "zara",
      "cellphones",
      "the gioi di dong",
      "dien may xanh",
      "fpt shop",
      "phong vu",
      "gearvn",
      "mainboard",
      "asus",
      "sua may tinh",
      "laptop",
    ],
  },
  {
    canonicalName: "Hóa đơn",
    aliases: ["hoa don", "dien nuoc", "tien nha", "utilities", "bills"],
    type: "EXPENSE",
    keywords: [
      "tien dien",
      "evn",
      "tien nuoc",
      "cap nuoc",
      "tien mang",
      "internet",
      "wifi",
      "viettel",
      "vinaphone",
      "mobifone",
      "vnpt",
      "fpt telecom",
      "nap the",
      "cuoc dien thoai",
      "tien nha",
      "thue nha",
      "tien phong",
      "tien tro",
      "phi quan ly",
      "phi dich vu",
      "chung cu",
      "icloud",
      "google one",
    ],
  },
  {
    canonicalName: "Giải trí",
    aliases: ["giai tri", "entertainment", "du lich"],
    type: "EXPENSE",
    keywords: [
      "cgv",
      "lotte cinema",
      "galaxy cinema",
      "bhd star",
      "beta cinemas",
      "xem phim",
      "ve phim",
      "netflix",
      "spotify",
      "youtube premium",
      "steam",
      "playstation",
      "game",
      "karaoke",
      "bida",
      "billard",
      "bowling",
      "du lich",
      "khach san",
      "homestay",
      "resort",
      "booking",
      "agoda",
      "traveloka",
      "klook",
    ],
  },
  {
    canonicalName: "Sức khỏe",
    aliases: ["suc khoe", "y te", "thuoc", "health"],
    type: "EXPENSE",
    keywords: [
      "mua thuoc",
      "tien thuoc",
      "nha thuoc",
      "long chau",
      "pharmacity",
      "an khang",
      "kham benh",
      "vien phi",
      "benh vien",
      "phong kham",
      "nha khoa",
      "rang ham mat",
      "xet nghiem",
      "tiem chung",
      "vac xin",
      "vaccine",
      "bao hiem y te",
      "bhyt",
      "gym",
      "yoga",
      "pilates",
      "the thao",
      "cau long",
      "bong da",
      "pickleball",
      "boi loi",
    ],
  },
  {
    canonicalName: "Lương",
    aliases: ["luong", "salary", "payroll"],
    type: "INCOME",
    keywords: [
      "luong",
      "thanh toan luong",
      "tra luong",
      "salary",
      "payroll",
      "tam ung luong",
    ],
  },
  {
    canonicalName: "Thưởng",
    aliases: ["thuong", "bonus"],
    type: "INCOME",
    keywords: [
      "thuong",
      "bonus",
      "hoa hong",
      "commission",
      "li xi",
      "mung tuoi",
    ],
  },
  {
    canonicalName: "Freelance",
    aliases: ["freelance", "lam them", "du an"],
    type: "INCOME",
    keywords: [
      "freelance",
      "nhan tien du an",
      "thanh toan hop dong",
      "cat xe",
      "royalty",
      "affiliate",
    ],
  },
  {
    canonicalName: "Nợ phải trả",
    aliases: ["no phai tra", "tra no", "no vay", "vay no", "tra the tin dung"],
    type: "EXPENSE",
    keywords: [
      "tra no",
      "thanh toan no",
      "tra no vay",
      "tat toan",
      "tra goc",
      "tra lai vay",
      "tra tien no",
      "dong tien vay",
      "fe credit",
      "home credit",
      "shinhan",
      "mb shinsei",
      "tra the tin dung",
      "thanh toan the",
      "du no the",
    ],
  },
  {
    canonicalName: "Nợ phải thu",
    aliases: ["no phai thu", "thu no", "nguoi tra no", "duoc tra no"],
    type: "INCOME",
    keywords: [
      "thu no",
      "duoc tra no",
      "nguoi khac tra",
      "doi no",
      "tra no cho",
      "tra tien muon",
      "hoan no",
      "nhan tra no",
      "ban tra no",
      "a tra no",
      "tra no tien",
    ],
  },
  {
    canonicalName: "Nợ phải trả",
    aliases: ["di vay", "vay tien", "giai ngan"],
    type: "INCOME",
    keywords: [
      "giai ngan",
      "vay tien",
      "muon tien",
      "vay tin chap",
      "vay the chap",
      "vay ngan hang",
      "nhan tien vay",
      "nhan tien muon",
    ],
  },
  {
    canonicalName: "Nợ phải thu",
    aliases: ["cho vay", "cho muon"],
    type: "EXPENSE",
    keywords: [
      "cho vay",
      "cho muon",
      "cho muon tien",
      "chuyen cho vay",
      "cho ban muon",
      "cho anh vay",
    ],
  },
  {
    canonicalName: "Nhà ở & Tiền trọ",
    aliases: ["nha o", "tien tro", "nha o tien tro", "thue nha", "tien phong", "tro"],
    type: "EXPENSE",
    keywords: [
      "tien phong",
      "tien tro",
      "thue nha",
      "tien thue nha",
      "tien coc",
      "dat coc phong",
      "sua nha",
      "dien nuoc nha",
      "noi that",
      "do dung bep",
    ],
  },
  {
    canonicalName: "Giáo dục & Học tập",
    aliases: ["giao duc", "hoc tap", "giao duc hoc tap", "education"],
    type: "EXPENSE",
    keywords: [
      "udemy",
      "coursera",
      "khoa hoc",
      "hoc phi",
      "sach chuyen nganh",
      "chung chi",
      "do hoc tap",
      "hoc tieng anh",
      "gia su",
      "mua sach",
    ],
  },
  {
    canonicalName: "Làm đẹp & Bản thân",
    aliases: ["lam dep", "ban than", "lam dep ban than", "barber", "spa"],
    type: "EXPENSE",
    keywords: [
      "cat toc",
      "barber",
      "dong tay barber",
      "salon",
      "cham soc da",
      "spa",
      "lam mong",
      "nail",
      "nuoc hoa",
    ],
  },
  {
    canonicalName: "Bảo hiểm",
    aliases: ["bao hiem", "insurance"],
    type: "EXPENSE",
    keywords: [
      "bao hiem xe may",
      "bao hiem o to",
      "bao hiem nhan tho",
      "bao hiem suc khoe",
      "bao hiem tai nan",
      "manulife",
      "prudential",
      "daiichi",
      "bao viet",
    ],
  },
  {
    canonicalName: "Từ thiện & Quà tặng",
    aliases: ["tu thien", "qua tang", "tu thien qua tang", "mung cuoi", "hieu hi"],
    type: "EXPENSE",
    keywords: [
      "mung cuoi",
      "tien mung",
      "dam cuoi",
      "hieu hi",
      "mung sinh nhat",
      "qua tang",
      "qua bieu",
      "bieu bo me",
      "quyen gop",
      "tu thien",
      "ung ho",
    ],
  },
  {
    canonicalName: "Hỗ trợ & Trợ cấp",
    aliases: ["ho tro", "tro cap", "ho tro tro cap", "gia dinh"],
    type: "INCOME",
    keywords: [
      "bo ho tro",
      "me gui tien",
      "tien sinh hoat",
      "me chuyen tien",
      "bo chuyen tien",
      "gia dinh chu cap",
      "nguoi than cho",
      "tro cap",
    ],
  },
  {
    canonicalName: "Lợi tức đầu tư",
    aliases: ["loi tuc", "loi tuc dau tu", "tien lai", "dividend"],
    type: "INCOME",
    keywords: [
      "co tuc",
      "tien lai",
      "lai tiet kiem",
      "lai cho vay",
      "chot loi",
      "loi nhuan dau tu",
      "tien thue nha",
    ],
  },
  {
    canonicalName: "Chứng khoán",
    aliases: ["chung khoan", "co phieu", "stock"],
    type: "EXPENSE",
    keywords: [
      "vps",
      "ssi",
      "tcbs",
      "vndirect",
      "co phieu",
      "chung khoan",
      "chung chi quy",
      "etf",
      "novaland",
      "fpt",
    ],
  },
  {
    canonicalName: "Chứng khoán",
    aliases: ["chung khoan", "co phieu", "stock"],
    type: "INCOME",
    keywords: [
      "vps chuyen",
      "ban co phieu",
      "rut tien chung khoan",
      "co tuc chung khoan",
    ],
  },
  {
    canonicalName: "Crypto",
    aliases: ["crypto", "tien ao", "coin", "bitcoin"],
    type: "EXPENSE",
    keywords: [
      "binance",
      "bybit",
      "usdt",
      "btc",
      "eth",
      "bitcoin",
      "mua coin",
      "staking",
    ],
  },
  {
    canonicalName: "Vàng",
    aliases: ["vang", "gold", "sjc"],
    type: "EXPENSE",
    keywords: [
      "vang mieng",
      "sjc",
      "vang nhan",
      "pnj",
      "doji",
      "vang 9999",
      "mua vang",
    ],
  },
  {
    canonicalName: "Tiết kiệm",
    aliases: ["tiet kiem", "saving"],
    type: "EXPENSE",
    keywords: [
      "gui tiet kiem",
      "so tiet kiem",
      "tiet kiem online",
      "tiet kiem tich luy",
    ],
  },
  {
    canonicalName: "Quỹ dự phòng",
    aliases: ["quy du phong", "emergency fund"],
    type: "EXPENSE",
    keywords: [
      "trich quy",
      "quy khan cap",
      "quy du phong",
    ],
  },
];

/**
 * Tìm tên danh mục khớp nhất trong danh sách availableCategories của người dùng
 */
function resolveUserCategoryName(
  desiredCanonical: string,
  aliases: string[],
  availableCategories: string[],
  fallbackDefault: string
): string {
  if (!availableCategories || availableCategories.length === 0) {
    return desiredCanonical;
  }

  const desiredNorm = normalizeVietnamese(desiredCanonical);

  // 1. Khớp chính xác (không phân biệt hoa thường / dấu)
  for (const cat of availableCategories) {
    if (normalizeVietnamese(cat) === desiredNorm) {
      return cat;
    }
  }

  // 2. Khớp theo alias
  for (const alias of aliases) {
    const aliasNorm = normalizeVietnamese(alias);
    for (const cat of availableCategories) {
      const catNorm = normalizeVietnamese(cat);
      if (catNorm === aliasNorm || catNorm.includes(aliasNorm)) {
        return cat;
      }
    }
  }

  // 3. Khớp fallbackDefault ("Chi tiêu khác" / "Thu nhập khác")
  const fallbackNorm = normalizeVietnamese(fallbackDefault);
  for (const cat of availableCategories) {
    if (normalizeVietnamese(cat) === fallbackNorm) {
      return cat;
    }
  }

  return desiredCanonical;
}

/**
 * Tự động phân loại danh mục giao dịch dựa trên nội dung diễn giải (hỗ trợ tiếng Việt không dấu & có dấu)
 */
export function classifyCategoryByKeywords(
  note: string,
  type: "INCOME" | "EXPENSE",
  availableCategories: string[]
): { categoryName: string; confidence: number } {
  const normNote = " " + normalizeVietnamese(note) + " ";

  for (const rule of CATEGORY_RULES) {
    if (rule.type !== type) continue;

    for (const kw of rule.keywords) {
      const normKw = normalizeVietnamese(kw);
      const rgx = new RegExp(`(?:^|\\s)${normKw}(?:\\s|$)`);
      if (rgx.test(normNote)) {
        const fallback = type === "INCOME" ? "Thu nhập khác" : "Chi tiêu khác";
        return {
          categoryName: resolveUserCategoryName(
            rule.canonicalName,
            rule.aliases,
            availableCategories,
            fallback
          ),
          confidence: 0.95,
        };
      }
    }
  }

  const defaultCanonical = type === "INCOME" ? "Thu nhập khác" : "Chi tiêu khác";
  const defaultAliases =
    type === "INCOME"
      ? ["thu nhap khac", "other income", "khac"]
      : ["chi tieu khac", "other expense", "khac"];

  return {
    categoryName: resolveUserCategoryName(
      defaultCanonical,
      defaultAliases,
      availableCategories,
      defaultCanonical
    ),
    confidence: 0.85,
  };
}

/**
 * Chuyển chuỗi ngày giờ Việt Nam ("DD/MM/YYYY HH:mm:ss", "DD/MM/YYYY", "YYYY-MM-DD") sang ISO 8601 (+07:00)
 */
export function parseVietnameseDateToIso(raw: string): string | null {
  const cleaned = raw.trim();

  // 1. DD/MM/YYYY [HH:mm[:ss]] hoặc DD-MM-YYYY [HH:mm[:ss]] (phải khớp trọn vẹn chuỗi ngày giờ)
  const dmyMatch = cleaned.match(
    /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, "0");
    const month = dmyMatch[2].padStart(2, "0");
    const year = dmyMatch[3];
    const hour = (dmyMatch[4] ?? "00").padStart(2, "0");
    const minute = (dmyMatch[5] ?? "00").padStart(2, "0");
    const second = (dmyMatch[6] ?? "00").padStart(2, "0");
    return `${year}-${month}-${day}T${hour}:${minute}:${second}+07:00`;
  }

  // DD/MM/YY
  const shortYear = cleaned.match(/^(\d{1,2})([\/-])(\d{1,2})\2(\d{2})(\s+\d{1,2}:\d{1,2}(?::\d{1,2})?)?$/);
  if (shortYear) return parseVietnameseDateToIso(`${shortYear[1]}/${shortYear[3]}/20${shortYear[4]}${shortYear[5] ?? ""}`);

  // 2. YYYY-MM-DD [HH:mm[:ss]]
  const ymdMatch = cleaned.match(
    /^(\d{4})[\/\-\.](\d{1,2})[\/\-\.](\d{1,2})(?:[\sT]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/
  );
  if (ymdMatch) {
    const year = ymdMatch[1];
    const month = ymdMatch[2].padStart(2, "0");
    const day = ymdMatch[3].padStart(2, "0");
    const hour = (ymdMatch[4] ?? "00").padStart(2, "0");
    const minute = (ymdMatch[5] ?? "00").padStart(2, "0");
    const second = (ymdMatch[6] ?? "00").padStart(2, "0");
    return `${year}-${month}-${day}T${hour}:${minute}:${second}+07:00`;
  }

  return null;
}

/**
 * Tìm ngày giờ chi tiết "DD/MM/YYYY HH:mm:ss" nhúng bên trong nội dung diễn giải (thường gặp ở Techcombank / ShopeePay)
 */
function extractEmbeddedDateTimeIso(noteText: string, baseIsoDate: string): string {
  const match = noteText.match(
    /\b(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\b/
  );
  if (!match) return baseIsoDate;

  const embeddedDatePrefix = `${match[3]}-${match[2]}-${match[1]}`;
  if (baseIsoDate.startsWith(embeddedDatePrefix)) {
    return `${embeddedDatePrefix}T${match[4]}:${match[5]}:${match[6]}+07:00`;
  }
  return baseIsoDate;
}

/**
 * Chuyển chuỗi tiền tệ ("35,000", "1.000.000", "86,930 VND") thành số dương.
 * Kiểm tra nghiêm ngặt để KHÔNG BAO GIỜ nhận nhầm mã bút toán kiểu "FT26246040431935\BNK".
 */
function parseCurrencyNumber(raw: string): number {
  // Giữ nguyên phần thập phân: "1.234.567,89" → 1234567.89 (trước đây bị đọc thành 123456789)
  const parsed = parseAmountString(raw);
  return parsed ? parsed.value : NaN;
}

/**
 * Đọc một ô số tiền (chuỗi hoặc số thực từ Excel) kèm dấu hiệu âm / ghi có (CR).
 * Ô số của Excel được dùng trực tiếp, không qua chuỗi, nên không mất chữ số lẻ.
 */
function parseAmountCell(cell: unknown): ParsedAmount | null {
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) return null;
    return { value: Math.abs(cell), negative: cell < 0, credit: false };
  }
  return parseAmountString(String(cell ?? ""));
}

/**
 * Nhận diện sao kê THẺ TÍN DỤNG từ văn bản: trên sao kê thẻ, số âm / CR là khoản ghi có
 * (thanh toán thẻ, hoàn tiền) — ngược với sao kê tài khoản, nơi số âm là tiền ra.
 */
function isCreditCardStatementText(text: string): boolean {
  const n = normalizeVietnamese(text);
  if (/\b(han muc tin dung|credit limit|du no cuoi ky|thanh toan toi thieu|minimum payment|sao ke the tin dung|credit card statement)\b/.test(n)) {
    return true;
  }
  // Số thẻ bị che: "4123 **** **** 5678", "4123xxxxxxxx5678"
  return /\b\d{4}[\s-]*(?:[*xX•]{4}[\s-]*){2}\d{4}\b|\b\d{4,6}[*xX•]{6,}\d{4}\b/.test(text);
}

/**
 * Chiều giao dịch của một ô số tiền có dấu (cột số tiền duy nhất).
 *  - Hậu tố CR → luôn là tiền vào.
 *  - Sao kê thẻ tín dụng: số âm = ghi có (INCOME), số dương = chi tiêu.
 *  - Sao kê tài khoản có cột mang cả số âm lẫn số dương: âm = EXPENSE, dương = INCOME.
 *  - "+" đứng đầu → tiền vào.
 * Trả về null khi không xác định được từ dấu (để dùng cột "Loại" hoặc mặc định).
 */
function typeFromSignedAmount(
  parsed: ParsedAmount,
  raw: string,
  ctx: { isCardStatement: boolean; signedColumn: boolean }
): "INCOME" | "EXPENSE" | null {
  if (parsed.credit) return "INCOME";
  // Sao kê thẻ: chỉ số âm mới mang nghĩa ghi có; số dương để cột "Loại" / mặc định (chi tiêu) quyết định.
  if (ctx.isCardStatement) return parsed.negative ? "INCOME" : null;
  if (raw.trim().startsWith("+")) return "INCOME";
  if (ctx.signedColumn) return parsed.negative ? "EXPENSE" : "INCOME";
  return null;
}

/**
 * Kiểm tra xem một dòng có phải là dòng tổng kết / chân trang / tiêu đề bảng cần dừng gộp diễn giải không
 */
function isFooterOrHeaderRowText(rowText: string): boolean {
  const patterns = [
    /Tổng phát sinh/i,
    /Total amount incurred/i,
    /Cộng doanh số/i,
    /Total volume/i,
    /Số dư cuối kỳ/i,
    /Closing balance/i,
    /Ending balance/i,
    /Số dư đầu kỳ/i,
    /Opening balance/i,
    // Dòng tổng kết của sao kê thẻ tín dụng
    /Dư nợ (?:cuối kỳ|đầu kỳ|kỳ trước|hiện tại|sao kê)/i,
    /Tổng dư nợ/i,
    /Số tiền thanh toán tối thiểu/i,
    /Thanh toán tối thiểu/i,
    /Minimum (?:payment|amount due)/i,
    /Hạn mức tín dụng/i,
    /Credit limit/i,
    /Available credit/i,
    /Statement balance/i,
    /(?:Previous|New) balance/i,
    /Ngày đến hạn thanh toán/i,
    /Payment due date/i,
    /Beginning balance/i,
    /Ngày thực hiện/i,
    /Ngày giao dịch/i,
    /Transaction Date/i,
    /Reference Number/i,
    /Remitter Bank/i,
    /Bảng sao kê được in tự động/i,
    /Statement to be printed automatically/i,
    /Phiếu này được in từ dịch vụ ngân hàng điện tử/i,
    /This document was generated from Techcombank/i,
    /Diễn giải\/\s*Description:/i,
    /Trang số:/i,
    /SAO KÊ TÀI KHOẢN/i,
    /SỔ PHỤ KIÊM PHIẾU BÁO NỢ/i,
    /ACCOUNT STATEMENT/i,
    /BANK STATEMENT/i,
  ];
  return patterns.some((p) => p.test(rowText));
}

/**
 * Phân tích chuyên biệt cho Sao kê Techcombank (8 cột ngang, căn giữa theo chiều dọc từng dòng giao dịch):
 * Cột 1: Ngày giao dịch (X < 110)
 * Cột 2: Đối tác / Remitter (110 <= X < 205)
 * Cột 3: NH Đối tác / Remitter Bank (205 <= X < 310)
 * Cột 4: Diễn giải / Details (310 <= X < 425)
 * Cột 5: Số bút toán / Transaction No (425 <= X < 535)
 * Cột 6: Nợ TKTT / Debit (535 <= X < 640)
 * Cột 7: Có TKTT / Credit (640 <= X < 740)
 * Cột 8: Số dư / Balance (X >= 740)
 */
export function parseTechcombankPositionedItems(
  items: PdfPositionedItem[],
  availableCategories: string[]
): LocalParseResult | null {
  // Xác định ranh giới cột mặc định chuẩn Techcombank (và tinh chỉnh động từ dòng tiêu đề nếu có)
  const dateMaxX = 110;
  const remitterMaxX = 205;
  const bankMaxX = 310;
  const detailsMaxX = 425;
  let txNoMaxX = 535;
  let debitMaxX = 640;
  let creditMaxX = 740;

  const debitHeader = items.find((it) => /^(?:Nợ TKTT|Debit)$/i.test(it.text));
  const creditHeader = items.find((it) => /^(?:Có TKTT|Credit)$/i.test(it.text));
  const balanceHeader = items.find((it) => /^(?:Số dư \(2\)|Balance)$/i.test(it.text));
  const txNoHeader = items.find((it) => /^(?:Số bút toán|Transaction No)$/i.test(it.text));

  if (txNoHeader && debitHeader) {
    txNoMaxX = (txNoHeader.x + debitHeader.x) / 2 + 15;
  }
  if (debitHeader && creditHeader) {
    debitMaxX = (debitHeader.x + creditHeader.x) / 2 + 15;
  }
  if (creditHeader && balanceHeader) {
    creditMaxX = (creditHeader.x + balanceHeader.x) / 2 + 15;
  }

  // Nhóm các phần tử theo từng trang
  const pagesMap = new Map<number, PdfPositionedItem[]>();
  for (const it of items) {
    const arr = pagesMap.get(it.page) ?? [];
    arr.push(it);
    pagesMap.set(it.page, arr);
  }

  interface RawTcbTx {
    recordedAt: string;
    remitter: string;
    remitterBank: string;
    details: string;
    txNo: string;
    debitAmount: number | null;
    creditAmount: number | null;
  }

  const extractedTxs: RawTcbTx[] = [];
  let ignoredAppendixCount = 0;

  // Tên chủ tài khoản (để nhận biết chuyển khoản cho chính mình sang ngân hàng khác)
  const holderName = findLabelValue(items, /^(?:Tên khách hàng|Customer name|Tên tài khoản|Account name)/i);
  const holderKey = holderName ? normalizeVietnamese(holderName) : "";

  // Dòng tổng kết in trên sao kê — để đối chiếu với các dòng đã trích xuất
  let statementDebit: number | null = null;
  let statementCredit: number | null = null;
  let openingBalance: number | null = null;
  let endingBalance: number | null = null;

  for (const [, pageItems] of pagesMap.entries()) {
    // 0. Trang Phụ lục "Giao dịch Sinh lời tự động" (CD Bảo Lộc): biến động nội bộ giữa TKTT và chứng chỉ
    //    tiền gửi, KHÔNG nằm trong "Cộng doanh số" → bỏ qua cả trang thay vì trông vào vị trí tiêu đề.
    const pageText = pageItems.map((it) => it.text).join(" ");
    if (/SINH LỜI TỰ ĐỘNG|AUTO EARNING|Phụ lục\s*\/\s*Appendix|Giá trị CCTG phân bổ|Allocated Value of CDBL/i.test(pageText)) {
      ignoredAppendixCount += pageItems.filter(
        // bỏ dòng giờ in ở chân trang (Y < 50)
        (it) => it.x < 150 && it.y > 50 && parseVietnameseDateToIso(it.text) !== null
      ).length;
      continue;
    }

    for (const it of pageItems) {
      const sameRowNumbers = (label: PdfPositionedItem) =>
        pageItems
          .filter((o) => o !== label && o.x > label.x && Math.abs(o.y - label.y) <= 4)
          .map((o) => ({ x: o.x, v: parseCurrencyNumber(o.text) }))
          .filter((o) => !isNaN(o.v));
      if (/Cộng doanh số|Total volume/i.test(it.text)) {
        for (const n of sameRowNumbers(it)) {
          if (n.x >= txNoMaxX && n.x < debitMaxX) statementDebit = (statementDebit ?? 0) + n.v;
          else if (n.x >= debitMaxX && n.x < creditMaxX) statementCredit = (statementCredit ?? 0) + n.v;
        }
        if (statementDebit === null) statementDebit = 0;
        if (statementCredit === null) statementCredit = 0;
      } else if (/^(?:Số dư đầu kỳ|Opening balance)/i.test(it.text)) {
        const nums = sameRowNumbers(it);
        if (nums.length) openingBalance = nums[nums.length - 1].v;
      } else if (/^(?:Số dư cuối kỳ|Ending balance)/i.test(it.text)) {
        const nums = sameRowNumbers(it);
        if (nums.length) endingBalance = nums[nums.length - 1].v;
      }
    }

    // 1. Tìm giới hạn trên (topY) và giới hạn dưới (bottomY) của vùng bảng giao dịch trên trang này
    let topY = Infinity;
    let bottomY = 50; // Luôn loại bỏ dòng chân trang ở Y < 50 (chứa giờ in 05/10/2026 22:56:24)

    for (const it of pageItems) {
      if (
        it.text.length < 45 &&
        /^(?:Số dư đầu kỳ|Opening balance|Transaction Date|Ngày giao dịch \(1\)|Remitter Bank)/i.test(
          it.text
        )
      ) {
        topY = Math.min(topY, it.y - 6);
      }
      if (
        /Cộng doanh số|Total volume|Số dư cuối kỳ|Ending balance|Diễn giải\/\s*Description|^\(1\):|^\(2\):|Phiếu này được in từ dịch vụ|This document was generated/i.test(
          it.text
        )
      ) {
        // Chỉ dòng tổng kết / chân trang NẰM DƯỚI tiêu đề bảng mới giới hạn đáy bảng
        if (it.y < topY) bottomY = Math.max(bottomY, it.y + 6);
      }
    }

    const tableItems = pageItems.filter((it) => it.y < topY && it.y > bottomY);
    if (tableItems.length === 0) continue;

    // 2. Tìm các mỏ neo giao dịch (Transaction Anchors):
    // Mỗi dòng giao dịch có 1 ô Ngày (DD/MM/YYYY) ở cột 1 (X < dateMaxX)
    // VÀ ở cùng tọa độ Y (sai số <= 6pt) phải có Số tiền Nợ, Số tiền Có, hoặc Số dư
    const dateCandidates = tableItems.filter(
      (it) => it.x < dateMaxX && parseVietnameseDateToIso(it.text) !== null
    );

    const anchors: { y: number; isoDate: string }[] = [];
    for (const dc of dateCandidates) {
      const isoDate = parseVietnameseDateToIso(dc.text);
      if (!isoDate) continue;

      const hasNumericOnSameCenterY = tableItems.some(
        (other) =>
          other.x >= txNoMaxX &&
          Math.abs(other.y - dc.y) <= 6 &&
          !isNaN(parseCurrencyNumber(other.text))
      );

      if (hasNumericOnSameCenterY) {
        anchors.push({ y: dc.y, isoDate });
      }
    }

    // Sắp xếp các mỏ neo từ trên xuống dưới (Y giảm dần)
    anchors.sort((a, b) => b.y - a.y);
    if (anchors.length === 0) continue;

    // 3. Gom phần tử theo dải Y của từng dòng: các ô nhiều dòng (Đối tác / NH Đối tác / Diễn giải 3–6 dòng)
    //    được căn giữa theo mỏ neo, nên ranh giới giữa 2 dòng là trung điểm Y của 2 mỏ neo liền kề.
    //    Dòng đầu / cuối trang không có mỏ neo bên cạnh → nới tối đa EDGE_BAND_PT để không hút chữ rác.
    const EDGE_BAND_PT = 30;
    const bands = anchors.map((a, i) => ({
      upper: i === 0 ? a.y + EDGE_BAND_PT : (anchors[i - 1].y + a.y) / 2,
      lower: i === anchors.length - 1 ? a.y - EDGE_BAND_PT : (a.y + anchors[i + 1].y) / 2,
    }));
    const buckets: PdfPositionedItem[][] = anchors.map(() => []);

    for (const it of tableItems) {
      const idx = bands.findIndex((b) => it.y <= b.upper && it.y > b.lower);
      if (idx !== -1) buckets[idx].push(it);
    }

    // 4. Trích xuất dữ liệu từng giao dịch từ bucket tương ứng
    for (let i = 0; i < anchors.length; i++) {
      const anchor = anchors[i];
      const cellItems = buckets[i];

      // Sắp xếp từ trên xuống dưới (Y giảm dần), cùng Y thì từ trái sang phải (X tăng dần)
      cellItems.sort((a, b) =>
        Math.abs(b.y - a.y) > 2.5 ? b.y - a.y : a.x - b.x
      );

      const remitter = cellItems
        .filter((c) => c.x >= dateMaxX && c.x < remitterMaxX)
        .map((c) => c.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const remitterBank = cellItems
        .filter((c) => c.x >= remitterMaxX && c.x < bankMaxX)
        .map((c) => c.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const details = cellItems
        .filter((c) => c.x >= bankMaxX && c.x < detailsMaxX)
        .map((c) => c.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const txNo = cellItems
        .filter((c) => c.x >= detailsMaxX && c.x < txNoMaxX)
        .map((c) => c.text)
        .join(" ")
        .trim();

      const debitCells = cellItems.filter(
        (c) => c.x >= txNoMaxX && c.x < debitMaxX
      );
      const creditCells = cellItems.filter(
        (c) => c.x >= debitMaxX && c.x < creditMaxX
      );

      let debitAmount: number | null = null;
      for (const dc of debitCells) {
        const val = parseCurrencyNumber(dc.text);
        if (!isNaN(val) && val > 0) {
          debitAmount = val;
          break;
        }
      }

      let creditAmount: number | null = null;
      for (const cc of creditCells) {
        const val = parseCurrencyNumber(cc.text);
        if (!isNaN(val) && val > 0) {
          creditAmount = val;
          break;
        }
      }

      const finalRecordedAt = extractEmbeddedDateTimeIso(details, anchor.isoDate);

      extractedTxs.push({
        recordedAt: finalRecordedAt,
        remitter,
        remitterBank,
        details,
        txNo,
        debitAmount,
        creditAmount,
      });
    }
  }

  if (extractedTxs.length === 0) return null;

  const validTransactions: ParsedTransaction[] = [];
  let skipped = 0;

  for (const tx of extractedTxs) {
    const isIncome = tx.creditAmount !== null && tx.creditAmount > 0;
    const amount = isIncome ? tx.creditAmount : tx.debitAmount;
    if (!amount || amount <= 0) {
      skipped++;
      continue;
    }

    const type: "INCOME" | "EXPENSE" = isIncome ? "INCOME" : "EXPENSE";
    const counterpartyBank = shortenBankName(tx.remitterBank);
    // "FT26246040431935\BNK" → "FT26246040431935"
    const referenceNo = tx.txNo.split("\\")[0].replace(/\s+/g, "").trim();

    // Diễn giải + phần bổ sung chưa có trong diễn giải: Đối tác, ngân hàng đối tác (trừ chính Techcombank)
    const details = tx.details || referenceNo || "Giao dịch Techcombank";
    const extras: string[] = [];
    if (tx.remitter && !normalizeVietnamese(details).includes(normalizeVietnamese(tx.remitter))) {
      extras.push(tx.remitter);
    }
    if (counterpartyBank && counterpartyBank !== "Techcombank") extras.push(counterpartyBank);
    const fullNote = extras.length ? `${details} (${extras.join(" · ")})` : details;

    // Chuyển cho chính mình sang ngân hàng khác (VD Techcombank → TPBank của cùng chủ tài khoản)
    const remitterKey = normalizeVietnamese(tx.remitter);
    const isSelfTransfer =
      Boolean(holderKey) &&
      Boolean(counterpartyBank) &&
      counterpartyBank !== "Techcombank" &&
      (remitterKey === holderKey ||
        (!remitterKey && type === "INCOME" && normalizeVietnamese(tx.details).startsWith(holderKey + " ")));

    const { categoryName, confidence } = classifyCategoryByKeywords(
      `${fullNote} ${tx.remitter}`,
      type,
      availableCategories
    );

    const validated = ParsedTransactionSchema.safeParse({
      amount,
      type,
      categoryName,
      note: fullNote,
      recordedAt: tx.recordedAt,
      confidence,
      tag: suggestStatementTag(fullNote, categoryName),
      counterparty: tx.remitter || undefined,
      counterpartyBank: counterpartyBank || undefined,
      referenceNo: referenceNo || undefined,
      isSelfTransfer: isSelfTransfer || undefined,
    });

    if (validated.success) {
      validTransactions.push(validated.data);
    } else {
      skipped++;
    }
  }

  if (validTransactions.length === 0) return null;

  const parsedDebit = extractedTxs.reduce((s, t) => s + (t.creditAmount ? 0 : t.debitAmount ?? 0), 0);
  const parsedCredit = extractedTxs.reduce((s, t) => s + (t.creditAmount ?? 0), 0);
  const cents = (n: number) => Math.round(n * 100);
  let statementCheck: StatementCheck | undefined;
  if (statementDebit !== null || statementCredit !== null) {
    statementCheck = {
      openingBalance,
      endingBalance,
      statementDebit,
      statementCredit,
      parsedDebit,
      parsedCredit,
      isBalanced:
        cents(parsedDebit) === cents(statementDebit ?? 0) && cents(parsedCredit) === cents(statementCredit ?? 0),
    };
  } else if (openingBalance !== null && endingBalance !== null) {
    statementCheck = {
      openingBalance,
      endingBalance,
      statementDebit: null,
      statementCredit: null,
      parsedDebit,
      parsedCredit,
      isBalanced: cents(openingBalance - parsedDebit + parsedCredit) === cents(endingBalance),
    };
  }

  return {
    transactions: validTransactions,
    totalFound: extractedTxs.length,
    skipped,
    statementCheck,
    ignoredAppendixCount: ignoredAppendixCount || undefined,
  };
}

/** Giá trị nằm bên phải một nhãn trên cùng hàng (VD "Tên khách hàng/ Customer name:" → "PHAN HOANG NHAT") */
function findLabelValue(items: PdfPositionedItem[], labelRe: RegExp): string | null {
  for (const label of items) {
    if (!labelRe.test(label.text)) continue;
    const value = items
      .filter((o) => o.page === label.page && o !== label && o.x > label.x && Math.abs(o.y - label.y) <= 4)
      .sort((a, b) => a.x - b.x)[0];
    const text = value?.text.replace(/\s+/g, " ").trim();
    if (text && !/:\s*$/.test(text)) return text;
  }
  return null;
}

/**
 * Phân tích trực tiếp file PDF Sao kê Ngân hàng (Tự động nhận diện Techcombank, TPBank & mẫu bảng phổ thông)
 */
export function parseTpBankPdfLocally(
  buffer: Buffer,
  availableCategories: string[]
): LocalParseResult | null {
  const items = extractPositionedItemsFromPdfBuffer(buffer);
  if (items.length === 0) {
    return null;
  }

  const fullDocumentText = items.map((it) => it.text).join(" ");

  // Trích xuất Số tài khoản từ phần Header của sao kê (ví dụ: 100110122003 hoặc 53510122003)
  let detectedAccountNumber: string | undefined;
  const accMatch =
    fullDocumentText.match(/(?:Account\s*no\.?|Account's\s*number|Số tài khoản)\s*:?\s*(\d{8,16})/i) ||
    fullDocumentText.match(/\b(\d{10,14})\b/);
  if (accMatch) {
    detectedAccountNumber = accMatch[1];
  }

  // ── NHÁNH 1: Sao kê Techcombank (Sổ phụ kiêm phiếu báo Nợ/Có - 8 cột ngang) ──
  const isTechcombankStatement =
    // Nhận diện theo CẤU TRÚC bảng (tiêu đề cột riêng của Techcombank), không theo tên ngân hàng:
    // sao kê TPBank có thể chứa chữ "Techcombank" trong diễn giải chuyển khoản.
    /SỔ PHỤ KIÊM PHIẾU BÁO NỢ|Nợ TKTT|Có TKTT|Remitter Bank/i.test(fullDocumentText) &&
    /TECHCOMBANK|KỸ THƯƠNG VIỆT NAM|Nợ TKTT|Remitter Bank/i.test(fullDocumentText);

  if (isTechcombankStatement) {
    const tcbResult = parseTechcombankPositionedItems(items, availableCategories);
    if (tcbResult && tcbResult.transactions.length > 0) {
      return {
        ...tcbResult,
        detectedBank: "Techcombank",
        detectedAccountNumber,
      };
    }
  }

  const detectedBank = /Tiên Phong|TPBank/i.test(fullDocumentText) ? "TPBank" : undefined;

  // ── NHÁNH 2: Sao kê TPBank (6 cột dọc: Ngày thực hiện | Số GD | Diễn giải | Nợ | Có | Số dư) ──
  const rows: { page: number; y: number; cells: PdfPositionedItem[] }[] = [];
  for (const item of items) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && lastRow.page === item.page && Math.abs(lastRow.y - item.y) <= 3.5) {
      lastRow.cells.push(item);
    } else {
      rows.push({ page: item.page, y: item.y, cells: [item] });
    }
  }

  for (const r of rows) {
    r.cells.sort((a, b) => a.x - b.x);
  }

  const dateMaxX = 115;
  const refMaxX = 203;
  let descMaxX = 380;
  let debitMaxX = 444;
  let creditMaxX = 508;

  for (const r of rows) {
    const fullRow = r.cells.map((c) => c.text).join(" ");
    if (/Debit/i.test(fullRow) && /Credit/i.test(fullRow)) {
      const debitCell = r.cells.find((c) => /^Debit$/i.test(c.text));
      const creditCell = r.cells.find((c) => /^Credit$/i.test(c.text));
      const balanceCell = r.cells.find((c) => /^Balance$/i.test(c.text));
      if (debitCell) {
        descMaxX = Math.max(250, debitCell.x - 20);
      }
      if (debitCell && creditCell) {
        debitMaxX = (debitCell.x + creditCell.x) / 2;
      }
      if (creditCell && balanceCell) {
        creditMaxX = (creditCell.x + balanceCell.x) / 2;
      }
      break;
    }
  }

  interface PendingTx {
    recordedAt: string;
    refNo: string;
    explanationParts: string[];
    debitAmount: number | null;
    creditAmount: number | null;
  }

  const parsedPending: PendingTx[] = [];
  let currentTx: PendingTx | null = null;
  let insideTable = false;

  for (const r of rows) {
    if (r.y < 40) continue; // Bỏ qua dòng chân trang sát mép dưới
    const rowJoined = r.cells.map((c) => c.text).join(" ");

    if (isFooterOrHeaderRowText(rowJoined)) {
      if (/Ngày thực hiện|Transaction Date/i.test(rowJoined)) {
        insideTable = true;
      } else if (
        /Tổng phát sinh|Total amount incurred|Cộng doanh số|Total volume|Số dư cuối kỳ|Closing balance|Ending balance|Trang số:/i.test(
          rowJoined
        )
      ) {
        if (currentTx) {
          parsedPending.push(currentTx);
          currentTx = null;
        }
        insideTable = false;
      }
      continue;
    }

    const dateCells = r.cells.filter((c) => c.x < dateMaxX);
    const dateText = dateCells.map((c) => c.text).join(" ").trim();
    const isoDate = dateText ? parseVietnameseDateToIso(dateText) : null;

    if (isoDate) {
      insideTable = true;
      if (currentTx) {
        parsedPending.push(currentTx);
      }

      const refText = r.cells
        .filter((c) => c.x >= dateMaxX && c.x < refMaxX)
        .map((c) => c.text)
        .join(" ")
        .trim();

      const descText = r.cells
        .filter((c) => c.x >= refMaxX && c.x < descMaxX)
        .map((c) => c.text)
        .join(" ")
        .trim();

      const debitText = r.cells
        .filter((c) => c.x >= descMaxX && c.x < debitMaxX)
        .map((c) => c.text)
        .join("")
        .trim();

      const creditText = r.cells
        .filter((c) => c.x >= debitMaxX && c.x < creditMaxX)
        .map((c) => c.text)
        .join("")
        .trim();

      const debitVal = debitText ? parseCurrencyNumber(debitText) : NaN;
      const creditVal = creditText ? parseCurrencyNumber(creditText) : NaN;

      currentTx = {
        recordedAt: isoDate,
        refNo: refText,
        explanationParts: descText ? [descText] : [],
        debitAmount: !isNaN(debitVal) && debitVal > 0 ? debitVal : null,
        creditAmount: !isNaN(creditVal) && creditVal > 0 ? creditVal : null,
      };
    } else if (insideTable && currentTx) {
      const contDesc = r.cells
        .filter((c) => c.x >= refMaxX - 10 && c.x < descMaxX)
        .map((c) => c.text)
        .join(" ")
        .trim();

      if (contDesc) {
        currentTx.explanationParts.push(contDesc);
      }

      if (currentTx.debitAmount === null && currentTx.creditAmount === null) {
        const debitText = r.cells
          .filter((c) => c.x >= descMaxX && c.x < debitMaxX)
          .map((c) => c.text)
          .join("")
          .trim();
        const creditText = r.cells
          .filter((c) => c.x >= debitMaxX && c.x < creditMaxX)
          .map((c) => c.text)
          .join("")
          .trim();
        const dVal = debitText ? parseCurrencyNumber(debitText) : NaN;
        const cVal = creditText ? parseCurrencyNumber(creditText) : NaN;
        if (!isNaN(dVal) && dVal > 0) currentTx.debitAmount = dVal;
        if (!isNaN(cVal) && cVal > 0) currentTx.creditAmount = cVal;
      }
    }
  }

  if (currentTx) {
    parsedPending.push(currentTx);
  }

  if (parsedPending.length === 0) {
    return parseGenericTextPdfLocally(buffer, availableCategories);
  }

  const validTransactions: ParsedTransaction[] = [];
  let skipped = 0;

  for (const item of parsedPending) {
    const isIncome = item.creditAmount !== null && item.creditAmount > 0;
    const amount = isIncome ? item.creditAmount : item.debitAmount;
    if (!amount || amount <= 0) {
      skipped++;
      continue;
    }

    const type: "INCOME" | "EXPENSE" = isIncome ? "INCOME" : "EXPENSE";
    const fullNote = item.explanationParts.join(" ").replace(/\s+/g, " ").trim() || item.refNo;
    const { categoryName, confidence } = classifyCategoryByKeywords(
      fullNote,
      type,
      availableCategories
    );

    const candidate = {
      amount,
      type,
      categoryName,
      note: fullNote,
      recordedAt: item.recordedAt,
      confidence,
      tag: suggestStatementTag(fullNote, categoryName),
    };

    const validated = ParsedTransactionSchema.safeParse(candidate);
    if (validated.success) {
      validTransactions.push(validated.data);
    } else {
      skipped++;
    }
  }

  if (validTransactions.length === 0) {
    return null;
  }

  return {
    transactions: validTransactions,
    totalFound: parsedPending.length,
    skipped,
    detectedBank,
    detectedAccountNumber,
  };
}

/**
 * Fallback phân tích văn bản dòng cho các file PDF sao kê có định dạng bảng văn bản khác
 */
function parseGenericTextPdfLocally(
  buffer: Buffer,
  availableCategories: string[]
): LocalParseResult | null {
  const rawText = extractTextFromPdfBuffer(buffer);
  if (!rawText) return null;

  const lines = rawText.split("\n");
  const transactions: ParsedTransaction[] = [];
  let skipped = 0;
  const signCtx = { isCardStatement: isCreditCardStatementText(rawText), signedColumn: false };

  for (const line of lines) {
    if (isFooterOrHeaderRowText(line)) continue;
    const parts = line.split("|").map((p) => p.trim());
    if (parts.length < 3) continue;

    const isoDate = parseVietnameseDateToIso(parts[0]);
    if (!isoDate) continue;

    const numericCells: { idx: number; val: number; raw: string; parsed: ParsedAmount }[] = [];
    for (let i = parts.length - 1; i >= 1; i--) {
      const parsedAmt = parseAmountString(parts[i]);
      if (parsedAmt && parsedAmt.value > 0) {
        numericCells.unshift({ idx: i, val: parsedAmt.value, raw: parts[i], parsed: parsedAmt });
      }
    }

    if (numericCells.length === 0) continue;

    const amountCell =
      numericCells.length >= 2 ? numericCells[numericCells.length - 2] : numericCells[0];
    const type: "INCOME" | "EXPENSE" =
      typeFromSignedAmount(amountCell.parsed, amountCell.raw, signCtx) ?? "EXPENSE";

    const descParts = parts.slice(1, amountCell.idx).filter((p) => !/^\d{6,}$/.test(p));
    const note = descParts.join(" ").trim() || parts[1] || "Giao dịch sao kê";
    const { categoryName, confidence } = classifyCategoryByKeywords(
      note,
      type,
      availableCategories
    );

    const validated = ParsedTransactionSchema.safeParse({
      amount: amountCell.val,
      type,
      categoryName,
      note,
      recordedAt: isoDate,
      confidence,
      tag: suggestStatementTag(note, categoryName),
    });

    if (validated.success) {
      transactions.push(validated.data);
    } else {
      skipped++;
    }
  }

  if (transactions.length === 0) return null;

  return {
    transactions,
    totalFound: transactions.length + skipped,
    skipped,
  };
}

const DATE_HEADER = /\b(ngay|date|thoi gian|time|transaction date)\b/;
const AMOUNT_HEADER = /\b(so tien|amount|gia tri|ps no|ps co|ghi no|ghi co|no|co|debit|credit)\b/;
const DESC_HEADER = /\b(dien giai|mo ta|noi dung|ghi chu|note|description|explanation)\b/;

function readWorkbook(buffer: Buffer): XLSX.WorkBook {
  // raw: true — với CSV/văn bản, KHÔNG để thư viện tự đoán số / ngày theo định dạng Mỹ
  // (trước đây "05/11/2026" bị đọc thành 11/05 và "45.000,5" thành 45). Ô số / ngày thật của
  // file .xlsx vẫn giữ nguyên kiểu; chuỗi được đọc bằng parseAmountString / parseVietnameseDateToIso.
  // File .xlsx (zip, "PK") / .xls (OLE) đọc dạng nhị phân. CSV / văn bản luôn giải mã UTF-8
  // trước — nếu để thư viện tự đoán, CSV không có BOM bị đọc theo latin1 ("NgÃ y giao dá»ch").
  const isZip = buffer.length > 1 && buffer[0] === 0x50 && buffer[1] === 0x4b;
  const isOle = buffer.length > 3 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0;
  return isZip || isOle
    ? XLSX.read(buffer, { type: "buffer", cellDates: true, raw: true })
    : XLSX.read(buffer.toString("utf8").replace(/^\u{feff}/u, ""), { type: "string", cellDates: true, raw: true });
}

const sheetRows = (sheet: XLSX.WorkSheet) => XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: "" });

/** Bảng đầu tiên có dữ liệu — bảng mà `mapping` áp dụng */
function firstTable(workbook: XLSX.WorkBook): { name: string; rows: any[][] } | null {
  for (const name of workbook.SheetNames) {
    const rows = sheetRows(workbook.Sheets[name]);
    if (rows.length >= 2) return { name, rows };
  }
  return null;
}

/** Vài dòng đầu để người dùng tự chỉ cột, kèm chữ ký từng dòng để tìm cách đọc đã lưu */
export function previewSpreadsheet(buffer: Buffer): (TablePreview & { signatures: string[] }) | null {
  let table: ReturnType<typeof firstTable>;
  try {
    table = firstTable(readWorkbook(buffer));
  } catch {
    return null;
  }
  if (!table) return null;
  const head = table.rows.slice(0, PREVIEW_ROWS);
  const text = (c: unknown) => (c instanceof Date ? (Number.isNaN(c.getTime()) ? "" : c.toISOString().slice(0, 10)) : String(c ?? "")).slice(0, 80);
  const normalized = head.map((r) => r.map((c) => normalizeVietnamese(String(c ?? ""))));
  const found = normalized.findIndex((r) => r.some((c) => DATE_HEADER.test(c)) && r.some((c) => AMOUNT_HEADER.test(c)));
  // Không nhận ra tiêu đề: dòng nhiều ô chữ nhất thường là tiêu đề
  const filled = head.map((r) => r.filter((c) => typeof c === "string" && c.trim() && !parseAmountString(c)).length);
  const headerRow = found >= 0 ? found : filled.indexOf(Math.max(...filled));
  const header = normalized[headerRow];
  const col = (re: RegExp) => header.findIndex((c) => re.test(c));
  return {
    rows: head.map((r) => r.slice(0, 30).map(text)),
    signatures: head.map(headerSignature),
    mapping: {
      headerRow,
      date: col(DATE_HEADER),
      description: col(DESC_HEADER),
      amount: col(/\b(so tien|amount|gia tri)\b/),
      debit: col(/\b(no|ghi no|ps no|debit|chi)\b/),
      credit: col(/\b(co|ghi co|ps co|credit|thu)\b/),
    },
  };
}

/**
 * Phân tích trực tiếp file Excel / CSV không cần AI. Có `mapping` thì chỉ đọc bảng đầu tiên theo đúng các cột đó.
 */
export function parseExcelOrCsvLocally(
  buffer: Buffer,
  availableCategories: string[],
  mapping?: ColumnMapping
): LocalParseResult | null {
  try {
    const workbook = readWorkbook(buffer);
    const mappedSheet = mapping ? firstTable(workbook)?.name : undefined;
    const transactions: ParsedTransaction[] = [];
    let totalFound = 0;
    let skipped = 0;

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (mapping && sheetName !== mappedSheet) continue;
      const rows = sheetRows(sheet);
      if (rows.length < 2) continue;

      let headerIdx = -1;
      let dateCol = -1;
      let descCol = -1;
      let amountCol = -1;
      let debitCol = -1;
      let creditCol = -1;
      let typeCol = -1;
      let catCol = -1;
      let tagCol = -1;
      let partyCol = -1;
      let partyBankCol = -1;
      let refCol = -1;

      if (mapping) {
        headerIdx = mapping.headerRow;
        dateCol = mapping.date;
        descCol = mapping.description;
        amountCol = mapping.amount;
        debitCol = mapping.debit;
        creditCol = mapping.credit;
      }

      for (let r = 0; !mapping && r < Math.min(rows.length, PREVIEW_ROWS); r++) {
        const row = rows[r].map((c) => normalizeVietnamese(String(c ?? "")));
        const dIdx = row.findIndex((c) => DATE_HEADER.test(c));
        const aIdx = row.findIndex((c) => AMOUNT_HEADER.test(c));

        if (dIdx !== -1 && aIdx !== -1) {
          headerIdx = r;
          dateCol = dIdx;
          descCol = row.findIndex((c) => DESC_HEADER.test(c));
          debitCol = row.findIndex((c) => /\b(no|ghi no|ps no|debit|chi)\b/.test(c));
          creditCol = row.findIndex((c) => /\b(co|ghi co|ps co|credit|thu)\b/.test(c));
          amountCol = row.findIndex((c) => /\b(so tien|amount|gia tri)\b/.test(c));
          typeCol = row.findIndex((c) => /\b(loai|type|phan loai)\b/.test(c));
          catCol = row.findIndex((c) => /\b(danh muc|category|nhom)\b/.test(c));
          // Cột tùy chọn: Tag / Nhãn, Đối tác, NH Đối tác, Số bút toán (VD file Excel xuất từ Techcombank)
          tagCol = row.findIndex((c) => /^(tag|tags|nhan|the tag|tag chi tiet)$/.test(c));
          partyBankCol = row.findIndex((c) => /\b(nh doi tac|ngan hang doi tac|remitter bank|beneficiary bank)\b/.test(c));
          partyCol = row.findIndex(
            (c, i) => i !== partyBankCol && /\b(doi tac|remitter|ben nhan|nguoi nhan|counterparty)\b/.test(c)
          );
          refCol = row.findIndex((c) => /\b(so but toan|transaction no|ma giao dich|so tham chieu|reference)\b/.test(c));
          break;
        }
      }

      if (headerIdx === -1) continue;

      // Quy ước dấu của cột số tiền: sao kê thẻ tín dụng, hoặc cột có cả số âm lẫn số dương.
      const sheetText = rows.map((r) => (r ?? []).map((c) => String(c ?? "")).join(" ")).join("\n");
      let hasNegative = false;
      let hasPositive = false;
      if (amountCol !== -1) {
        for (let r = headerIdx + 1; r < rows.length; r++) {
          const p = parseAmountCell(rows[r]?.[amountCol]);
          if (!p || p.value <= 0 || p.credit) continue;
          if (p.negative) hasNegative = true;
          else hasPositive = true;
        }
      }
      const signCtx = {
        isCardStatement: isCreditCardStatementText(sheetText),
        // Có cột "Loại" thì cột đó quyết định chiều; dấu âm/dương chỉ dùng khi không có cột Loại.
        signedColumn: hasNegative && hasPositive && typeCol === -1,
      };

      for (let r = headerIdx + 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.length === 0) continue;

        const rawDate = row[dateCol];
        let isoDate: string | null = null;
        if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
          isoDate = rawDate.toISOString();
        } else if (rawDate) {
          isoDate = parseVietnameseDateToIso(String(rawDate));
        }

        if (!isoDate) continue;

        let amount = 0;
        let type: "INCOME" | "EXPENSE" = "EXPENSE";

        if (debitCol !== -1 && creditCol !== -1) {
          const dVal = parseAmountCell(row[debitCol])?.value ?? NaN;
          const cVal = parseAmountCell(row[creditCol])?.value ?? NaN;
          if (!isNaN(cVal) && cVal > 0) {
            amount = cVal;
            type = "INCOME";
          } else if (!isNaN(dVal) && dVal > 0) {
            amount = dVal;
            type = "EXPENSE";
          }
        } else if (amountCol !== -1) {
          const rawAmtStr = String(row[amountCol] ?? "").trim();
          const parsedAmt = parseAmountCell(row[amountCol]);
          const val = parsedAmt?.value ?? NaN;
          if (parsedAmt && !isNaN(val) && val > 0) {
            amount = val;
            // Dấu của số tiền (CR, âm/dương, "+") quyết định trước; không có dấu thì dùng cột "Loại".
            const signedType = typeFromSignedAmount(parsedAmt, rawAmtStr, signCtx);
            if (signedType) {
              type = signedType;
            } else if (typeCol !== -1) {
              const tNorm = normalizeVietnamese(String(row[typeCol] ?? ""));
              if (/\b(thu|income|co|credit|nap)\b/.test(tNorm)) {
                type = "INCOME";
              }
            }
          }
        }

        if (amount <= 0) continue;
        totalFound++;

        const cellText = (col: number) => (col !== -1 ? String(row[col] ?? "").replace(/\s+/g, " ").trim() : "");
        const details = descCol !== -1 ? String(row[descCol] ?? "").trim() : "";
        const counterparty = cellText(partyCol);
        const counterpartyBank = cellText(partyBankCol) ? shortenBankName(cellText(partyBankCol)) : "";
        const referenceNo = cellText(refCol).split("\\")[0].trim();
        // Đối tác / ngân hàng đối tác chưa có trong diễn giải → ghép vào ghi chú để không mất thông tin
        const extras: string[] = [];
        if (counterparty && !normalizeVietnamese(details).includes(normalizeVietnamese(counterparty))) {
          extras.push(counterparty);
        }
        if (counterpartyBank) extras.push(counterpartyBank);
        const baseNote = details || counterparty || "Giao dịch nhập từ bảng tính";
        const note = extras.length && details ? `${details} (${extras.join(" · ")})` : baseNote;
        const explicitCat = catCol !== -1 ? String(row[catCol] ?? "").trim() : "";
        // Tag có sẵn trong file: bỏ "#", ngoặc vuông (không phá định dạng "[Tag: ...]")
        const explicitTag = cellText(tagCol).replace(/^#+/, "").replace(/[[\]]/g, "").trim().slice(0, 60);

        const { categoryName, confidence } = explicitCat
          ? { categoryName: explicitCat, confidence: 1.0 }
          : classifyCategoryByKeywords(note, type, availableCategories);

        const validated = ParsedTransactionSchema.safeParse({
          amount,
          type,
          categoryName,
          note,
          recordedAt: isoDate,
          confidence,
          tag: explicitTag || suggestStatementTag(note, categoryName),
          counterparty: counterparty || undefined,
          counterpartyBank: counterpartyBank || undefined,
          referenceNo: referenceNo || undefined,
        });

        if (validated.success) {
          transactions.push(validated.data);
        } else {
          skipped++;
        }
      }
    }

    if (transactions.length === 0) return null;
    return { transactions, totalFound, skipped };
  } catch (err) {
    console.warn("[Local Excel Parser] Lỗi đọc Excel/CSV nội bộ:", err);
    return null;
  }
}
