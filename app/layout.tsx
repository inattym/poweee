import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "poweee",
    template: "%s | poweee",
  },
  description:
    "Live Utah canyon status, ski drive times, learned traffic baselines, and powder-day signals for Cottonwood resorts.",
  applicationName: "poweee",
  keywords: [
    "Utah skiing",
    "Alta",
    "Snowbird",
    "Brighton",
    "Solitude",
    "Little Cottonwood Canyon",
    "Big Cottonwood Canyon",
    "powder day",
    "ski traffic",
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
