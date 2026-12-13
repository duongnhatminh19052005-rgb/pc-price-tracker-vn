import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "PCGiá.vn — Giá Linh Kiện PC & Tin Phần Cứng Hằng Ngày",
    template: "%s | PCGiá.vn",
  },
  description:
    "Hệ thống tự động cập nhật giá linh kiện PC (CPU, VGA, Mainboard, RAM, SSD, PSU, Tản nhiệt, Vỏ Case) từ các shop lớn tại Việt Nam và tổng hợp tin tức phần cứng mới nhất trong 24h.",
  openGraph: {
    title: "PCGiá.vn — Giá Linh Kiện PC & Tin Phần Cứng Hằng Ngày",
    description:
      "So sánh giá linh kiện PC hằng ngày tại Việt Nam từ 10 shop (MemoryZone, GearVN, Tin Học Ngôi Sao, An Phát PC, TITEK, Hoàng Hà PC, KCCShop, Phong Vũ, TNC Store, Minh An Computer) kèm tra cứu Nguyễn Công PC & HACOM và tin phần cứng VideoCardz/TechPowerUp.",
    type: "website",
    locale: "vi_VN",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${plusJakarta.variable} ${jetbrainsMono.variable} dark h-full`}
    >
      <body className="min-h-full flex flex-col bg-[#0A0C10] text-[#F3F5F8] selection:bg-emerald-500/25 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
