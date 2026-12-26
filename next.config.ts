import type { NextConfig } from "next";

const isVercel = process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV);
const isDev = process.env.NODE_ENV === "development";

// Content-Security-Policy tĩnh (không dùng nonce để trang tĩnh như /login vẫn được prerender).
// - script/style 'unsafe-inline': Next chèn script inline khi hydrate; style inline do recharts/framer-motion.
// - vercel.live + pusher: thanh công cụ/comment trên bản Preview của Vercel.
// - form-action accounts.google.com: đăng nhập Google chuyển hướng sau khi submit form.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://vercel.live${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' https://vercel.live wss://ws-us3.pusher.com${isDev ? " ws: wss:" : ""}`,
  "frame-src https://vercel.live",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://accounts.google.com",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  ...(isVercel ? {} : { output: "standalone" }),
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  experimental: {
    serverActions: {
      // Xác nhận import sao kê có thể kèm ảnh hóa đơn (data URL đã nén) cho nhiều dòng trong một lần gửi.
      // Lưu ý: Vercel vẫn giới hạn body ~4,5 MB — giao diện import tự chặn trước ngưỡng đó.
      bodySizeLimit: "10mb",
    },
  },
  async redirects() {
    // Trang cũ đã gộp vào "Dòng tiền"; tham số month / year / wallet được Next giữ nguyên
    return [{ source: "/subscriptions", destination: "/income?tab=costs", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy,
          },
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(self), microphone=(self), geolocation=()",
          },
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
