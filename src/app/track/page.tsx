"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Phone, Ticket, Loader2, AlertCircle, ArrowRight, Clock, MessageCircle } from "lucide-react";
import { fetchMyOrders, fetchOrderByNumber } from "@/lib/api";
import { normalizeOrderNumber, normalizePhone, orderShareText, whatsappUrl, shopWhatsappUrl } from "@/lib/customer";
import { inr } from "@/lib/pricing";
import type { Order } from "@/types/print";

const STATUS_LABEL: Record<Order["orderStatus"], string> = {
  queued: "Uploaded",
  printing: "Printing now",
  ready: "Ready for pickup",
  collected: "Collected & purged",
};

function statusCls(o: Order) {
  if (o.orderStatus === "ready") return "bg-[#10B981] text-white";
  if (o.orderStatus === "printing") return "bg-[#4F46E5] text-white";
  if (o.orderStatus === "collected") return "bg-slate-900 text-white";
  return o.paymentStatus === "paid" ? "bg-emerald-100 text-emerald-800 border border-emerald-300" : "bg-amber-100 text-amber-800 border border-amber-300";
}

export default function TrackPage() {
  const [mode, setMode] = useState<"phone" | "number">("phone");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Order[] | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("velox_phone");
    if (saved) setValue(saved);
  }, []);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const found = mode === "phone"
        ? await fetchMyOrders(normalizePhone(value))
        : await fetchOrderByNumber(normalizeOrderNumber(value));
      setResults(found);
      if (!found.length) setError(mode === "phone"
        ? "No orders found for that number yet. Check the digits — or try your order number."
        : "No order with that number. It looks like VP-1234 (the number on your pickup pass).");
    } catch (err) {
      setResults(null);
      setError(err instanceof Error ? err.message : "Search failed. Try again.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto min-w-0">
      <header>
        <h1 className="font-display text-2xl font-extrabold tracking-tight inline-flex items-center gap-2">
          <Ticket className="size-6 text-[#4F46E5]" /> Track my order
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Closed the app or switched phones? Find your pickup pass again — no account needed.
        </p>
      </header>

      <form onSubmit={search} className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4 space-y-3">
        <div className="grid grid-cols-2 gap-1 rounded-full bg-slate-100 p-1" role="tablist" aria-label="Lookup method">
          <button type="button" onClick={() => setMode("phone")} aria-pressed={mode === "phone"}
            className={`rounded-full px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${mode === "phone" ? "bg-white shadow-sm text-slate-900" : "text-slate-500"}`}>
            <Phone className="size-3.5" /> By phone
          </button>
          <button type="button" onClick={() => setMode("number")} aria-pressed={mode === "number"}
            className={`rounded-full px-3 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${mode === "number" ? "bg-white shadow-sm text-slate-900" : "text-slate-500"}`}>
            <Ticket className="size-3.5" /> By order #
          </button>
        </div>

        <input
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder={mode === "phone" ? "Your WhatsApp number" : "e.g. VP-8492"}
          inputMode={mode === "phone" ? "tel" : "text"}
          autoComplete={mode === "phone" ? "tel" : "off"}
          className="w-full rounded-xl border border-[#E2E8F0] px-3 py-3 text-base outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        />

        <button type="submit" disabled={busy || value.trim().length < 4}
          className="w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-3 inline-flex items-center justify-center gap-2 transition">
          {busy ? <Loader2 className="size-5 animate-spin" /> : <Search className="size-5" />}
          Find my orders
        </button>

        {error && (
          <p className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-3 py-2">
            <AlertCircle className="size-4 shrink-0 mt-0.5" /> {error}
          </p>
        )}

        <p className="text-[11px] text-slate-400 text-center">
          Your PIN only appears on your own pickup pass — lists never expose it.
        </p>
      </form>

      <AnimatePresence>
        {results && results.length > 0 && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
            {results.map(o => (
              <div key={o.id} className="rounded-2xl bg-white border border-[#E2E8F0] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono font-extrabold truncate">#{o.orderNumber}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {o.fulfillmentType === "delivery" ? "Delivery" : (o.hubName ?? "Pickup")} · {new Date(o.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </p>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <p className="font-mono font-extrabold">{inr(o.totalAmount)}</p>
                    <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-extrabold ${statusCls(o)}`}>
                      {STATUS_LABEL[o.orderStatus]}{o.paymentStatus !== "paid" && o.orderStatus === "queued" ? " · unpaid" : ""}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-500 truncate">
                  {o.items.length} file{o.items.length > 1 ? "s" : ""} · {o.items.reduce((s, i) => s + i.billablePages * i.copies, 0)} pages
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Link href={`/order/${encodeURIComponent(o.orderNumber)}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#4F46E5] text-white px-3.5 py-2 text-xs font-bold">
                    Open pickup pass <ArrowRight className="size-3.5" />
                  </Link>
                  <a href={whatsappUrl(o.customerPhone, orderShareText(o))} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-800 px-3.5 py-2 text-xs font-bold">
                    <MessageCircle className="size-3.5" /> WhatsApp me / share
                  </a>
                </div>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex items-start gap-3">
        <Clock className="size-5 text-[#4F46E5] shrink-0 mt-0.5" />
        <div>
          <p className="font-bold text-sm">Still stuck?</p>
          <p className="text-xs text-slate-500 mt-0.5">Message the shop on WhatsApp with your order number and we'll sort it out.</p>
          <a href={shopWhatsappUrl("Hi VeloxPrint, I need help finding my order.")} target="_blank" rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] text-white px-3 py-2 text-xs font-bold">
            <MessageCircle className="size-3.5" /> Message the shop
          </a>
        </div>
      </div>
    </div>
  );
}
