import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Tomy Studio — Thiết kế tem nhãn",
  description: "Thiết kế, lưu và in tem nhãn Tomy chuẩn khổ giấy A4."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
