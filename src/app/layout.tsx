import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/jetbrains-mono";
import { SiteChrome } from "@/components/SiteChrome";
import { instagramLink } from "@/lib/social";
import "./globals.css";

/** Instagram is configured by env — no code change needed to set your shop handle. */
const ig = instagramLink(process.env.NEXT_PUBLIC_INSTAGRAM_HANDLE, process.env.NEXT_PUBLIC_INSTAGRAM_URL);
const instagramUrl = ig.url;
const instagramLabel = ig.label;

export const metadata: Metadata = {
  title: "VeloxPrint — Print in minutes",
  description: "Review printing costs, order documents for pickup or delivery, and track your private pass through PIN handover.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-[#F8FAFC] text-slate-900">
        <SiteChrome instagramUrl={instagramUrl} instagramLabel={instagramLabel}>{children}</SiteChrome>
      </body>
    </html>
  );
}

