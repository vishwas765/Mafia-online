import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const body = localFont({
  src: "./fonts/bricolage.woff2",
  variable: "--font-body",
  weight: "200 800",
  display: "swap",
});

const display = localFont({
  src: "./fonts/fraunces.woff2",
  variable: "--font-display",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Mafia Online",
  description: "A party game of Mafia played on your phones, hosted on one big screen.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e0d0c",
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body>{children}</body>
    </html>
  );
}
