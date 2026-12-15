import type { Metadata } from "next";
import { Inter, Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { SiteChrome } from "@/components/SiteChrome";
import { instagramLink } from "@/lib/social";
import "./globals.css";

/** Instagram is configured by env — no code change needed to set your shop handle. */
const ig = instagramLink(process.env.NEXT_PUBLIC_INSTAGRAM_HANDLE, process.env.NEXT_PUBLIC_INSTAGRAM_URL);
const instagramUrl = ig.url;
const instagramLabel = ig.label;

const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap" });
const jakarta = Plus_Jakarta_Sans({ variable: "--font-jakarta", subsets: ["latin"], weight: ["500", "700", "800"], display: "swap" });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["500", "700", "800"], display: "swap" });

export const metadata: Metadata = {
  title: "VeloxPrint — Print in minutes",
  description: "Upload documents, pay via UPI, pick up in ~10 minutes with a 4-digit PIN. Private document access and secure PIN collection.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${jakarta.variable} ${jetbrains.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col bg-[#F8FAFC] text-slate-900">
        <SiteChrome instagramUrl={instagramUrl} instagramLabel={instagramLabel}>{children}</SiteChrome>
      </body>
    </html>
  );
}

