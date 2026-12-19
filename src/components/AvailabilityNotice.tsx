"use client";

import Link from "next/link";
import { useState } from "react";
import { Calculator, Clock3, Loader2, RefreshCw, Ticket } from "lucide-react";

export function AvailabilityNotice({ loading, failed, retry, hasDraft = false }: {
  loading: boolean; failed: boolean; retry: () => Promise<unknown>; hasDraft?: boolean;
}) {
  const [retrying, setRetrying] = useState(false);
  if (loading) return <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-slate-600">
    <Loader2 className="size-5 animate-spin text-indigo-500" /> Checking shop availability…
  </p>;
  return (
    <section aria-labelledby="availability" className="rounded-3xl border border-indigo-100 bg-white p-6 text-center shadow-sm sm:p-9">
      <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-indigo-50 text-indigo-600"><Clock3 /></div>
      <h2 aria-live="polite" id="availability" className="mt-4 font-display text-xl font-extrabold">
        {failed ? "We couldn’t check shop availability" : "New orders are paused"}
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
        {failed ? "Check your connection and try again." : "No print shop is accepting new orders right now. This page checks again automatically."}
        {" "}If you already ordered, open your pass for payment and pickup updates.
      </p>
      {hasDraft && <p className="mt-2 text-sm font-medium text-indigo-800">Keep this tab open to keep your draft.</p>}
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Link href="/track" className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white">
          <Ticket className="size-4" /> View my orders
        </Link>
        <button type="button" disabled={retrying} onClick={async () => {
          setRetrying(true);
          try { await retry(); } finally { setRetrying(false); }
        }} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 disabled:opacity-50">
          <RefreshCw className={`size-4 ${retrying ? "animate-spin" : ""}`} /> {retrying ? "Checking…" : "Check again"}
        </button>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-3 text-sm font-semibold text-indigo-700">
        {!hasDraft && <Link href="/estimate" className="inline-flex items-center gap-1.5 hover:underline"><Calculator className="size-4" /> Estimate print cost</Link>}
        <Link href="/help" className="underline underline-offset-4">Get help</Link>
      </div>
    </section>
  );
}
