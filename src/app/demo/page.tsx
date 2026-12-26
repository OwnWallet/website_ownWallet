import type { Metadata } from "next";
import { DemoSandbox } from "./demo-sandbox";

export const metadata: Metadata = {
  title: "Dùng thử · OwnWallet",
  description: "Trải nghiệm bảng điều khiển, sổ giao dịch, ngân sách và tài sản ròng OwnWallet với dữ liệu mẫu — không cần đăng nhập.",
};

export default function DemoPage() {
  return <DemoSandbox />;
}
