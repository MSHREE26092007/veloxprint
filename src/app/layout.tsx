import type { Metadata } from "next";
import Link from "next/link";
import { Inter, Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import { Printer, ShieldCheck } from "lucide-react";
import { HubPill, ViewTabs } from "@/components/TopNav";
import { instagramLink } from "@/lib/social";
import "./globals.css";

/** Instagram is configured by env — no code change needed to set your shop handle. */
const ig = instagramLink(process.env.NEXT_PUBLIC_INSTAGRAM_HANDLE, process.env.NEXT_PUBLIC_INSTAGRAM_URL);
const instagramUrl = ig.url;
const instagramLabel = ig.label;

/** Lucide removed brand icons; this is the Instagram glyph. */
function InstagramGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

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
        <header className="sticky top-0 z-40 bg-white/92 backdrop-blur border-b border-[#E2E8F0]">
          <div className="mx-auto max-w-3xl px-4 py-2 sm:h-14 sm:py-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-center justify-between gap-3 min-w-0">
              <Link href="/" className="flex items-center gap-2 shrink-0">
                <span className="grid place-items-center size-8 rounded-[10px] bg-[#4F46E5] text-white shadow-sm shadow-indigo-200">
                  <Printer className="size-4.5" />
                </span>
                <span className="font-display font-extrabold text-lg tracking-tight">Velox<span className="text-[#4F46E5]">Print</span></span>
              </Link>
              <div className="sm:hidden min-w-0"><HubPill /></div>
            </div>
            <div className="flex items-center gap-3 min-w-0">
              <div className="hidden sm:block"><HubPill /></div>
              <div className="w-full sm:w-auto"><ViewTabs /></div>
            </div>
          </div>
        </header>

        <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-5 pb-44 sm:pb-10 min-w-0">{children}</main>

        <footer className="border-t border-[#E2E8F0] bg-white">
          <div className="mx-auto max-w-3xl px-4 py-4 space-y-2">
            <div className="flex items-start gap-2 text-xs text-slate-500">
              <ShieldCheck className="size-4 shrink-0 text-[#10B981] mt-0.5" />
              <span>
                <strong className="text-slate-700">Your documents stay private.</strong> Only the shop can open them for printing.
                Files are removed after PIN-verified collection; temporary deletion failures are retried.
              </span>
            </div>
            <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold" aria-label="Footer">
              <Link href="/track" className="text-[#4F46E5] hover:text-[#4338CA]">Track my order</Link>
              <Link href="/help" className="text-[#4F46E5] hover:text-[#4338CA]">Help &amp; FAQ</Link>
              {instagramUrl && (
                <a href={instagramUrl} target="_blank" rel="noreferrer me"
                  className="inline-flex items-center gap-1.5 text-[#4F46E5] hover:text-[#4338CA]">
                  <InstagramGlyph className="size-3.5" /> Follow {instagramLabel}
                </a>
              )}
            </nav>
          </div>
        </footer>
      </body>
    </html>
  );
}

