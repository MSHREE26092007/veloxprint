"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, LockKeyhole, Printer, ShieldCheck } from "lucide-react";
import { HubPill, ViewTabs } from "@/components/TopNav";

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

/** Host routing redirects to /admin/queue, so both SSR and the browser see the same pathname. */
export function SiteChrome({ children, instagramUrl, instagramLabel }: {
  children: React.ReactNode; instagramUrl: string | null; instagramLabel: string;
}) {
  const pathname = usePathname();
  const admin = pathname === "/admin" || pathname.startsWith("/admin/");

  // Keep storefront payment links and shop controls out of private checkout.
  if (pathname === "/test-order") return <>
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-4 font-bold">
        <Printer className="size-5 text-indigo-600" />VeloxPrint
        <span className="ml-auto rounded-full bg-indigo-50 px-3 py-1 text-xs text-indigo-800">Private test · ₹0 charged</span>
      </div>
    </header>
    <main className="mx-auto w-full min-w-0 max-w-5xl px-4 py-6">{children}</main>
  </>;

  if (admin) return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-800 bg-slate-950/95 text-white backdrop-blur">
        <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/admin/queue" aria-label="VeloxPrint Admin home" className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-indigo-500 text-white"><Printer className="size-5" /></span>
            <span className="min-w-0">
              <span className="block truncate font-display text-base font-extrabold tracking-tight sm:text-lg">VeloxPrint <span className="text-indigo-300">Admin</span></span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Shop operations</span>
            </span>
          </Link>
          <nav aria-label="Admin navigation" className="flex shrink-0 items-center gap-3">
            <span className="hidden items-center gap-1.5 text-xs font-medium text-slate-400 sm:inline-flex"><LockKeyhole className="size-3.5" /> Operator access</span>
            <a href={process.env.NEXT_PUBLIC_CUSTOMER_SITE_URL || "/"} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-2 text-[11px] font-bold text-slate-200 transition hover:border-slate-500 hover:text-white sm:text-xs">
              View customer site <ArrowUpRight className="size-3.5" />
            </a>
          </nav>
        </div>
      </header>
      <main className="mx-auto min-w-0 w-full max-w-6xl flex-1 px-4 py-6 pb-10 sm:px-6">{children}</main>
      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[11px] text-slate-500 sm:px-6">
          <span className="inline-flex items-center gap-1.5"><ShieldCheck className="size-3.5 text-indigo-500" /> VeloxPrint Admin · Authorized shop operators</span>
          <span>Lock the terminal when you leave the counter.</span>
        </div>
      </footer>
    </>
  );

  return (
    <>
      <header className="sticky top-0 z-40 bg-white/92 backdrop-blur border-b border-[#E2E8F0]">
        <div className="mx-auto max-w-5xl px-4 py-2 min-[940px]:h-14 min-[940px]:py-0 flex flex-col min-[940px]:flex-row min-[940px]:items-center min-[940px]:justify-between gap-3">
          <div className="flex items-center justify-between gap-3 min-w-0">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <span className="grid place-items-center size-8 rounded-[10px] bg-[#4F46E5] text-white shadow-sm shadow-indigo-200"><Printer className="size-4.5" /></span>
              <span className="font-display font-extrabold text-lg tracking-tight">Velox<span className="text-[#4F46E5]">Print</span></span>
            </Link>
            <div className="min-[940px]:hidden min-w-0"><HubPill /></div>
          </div>
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden min-[940px]:block"><HubPill /></div>
            <div className="w-full min-[940px]:w-auto"><ViewTabs /></div>
          </div>
        </div>
      </header>
      <main className="flex-1 mx-auto w-full max-w-3xl px-4 py-5 pb-10 min-w-0">{children}</main>
      <footer className={`border-t border-[#E2E8F0] bg-white ${pathname === "/" ? "pb-44" : ""}`}>
        <div className="mx-auto max-w-3xl px-4 py-4 space-y-2">
          <div className="flex items-start gap-2 text-xs text-slate-500">
            <ShieldCheck className="size-4 shrink-0 text-[#10B981] mt-0.5" />
            <span><strong className="text-slate-700">Your documents stay private.</strong> Only the shop can open them for printing.
              Files are removed after PIN-verified collection; temporary deletion failures are retried.</span>
          </div>
          <nav className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold" aria-label="Footer">
            <Link href="/track" className="text-[#4F46E5] hover:text-[#4338CA]">Track my order</Link>
            <Link href="/help" className="text-[#4F46E5] hover:text-[#4338CA]">Help &amp; FAQ</Link>
            <Link href="/help#privacy" className="text-indigo-700 hover:underline">Privacy &amp; files</Link>
            {instagramUrl && <a href={instagramUrl} target="_blank" rel="noreferrer me" className="inline-flex items-center gap-1.5 text-[#4F46E5] hover:text-[#4338CA]">
              <InstagramGlyph className="size-3.5" /> Follow {instagramLabel}
            </a>}
          </nav>
        </div>
      </footer>
    </>
  );
}
