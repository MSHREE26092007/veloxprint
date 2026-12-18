"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, Ticket, Loader2, AlertCircle, ArrowRight, KeyRound, MessageCircle } from "lucide-react";
import { clearSavedPasses, fetchMyOrders, recoverOrderAccess } from "@/lib/api";
import { normalizeOrderNumber, shopWhatsappUrl } from "@/lib/customer";
import { inr } from "@/lib/pricing";
import type { Order } from "@/types/print";

function statusLabel(order: Order): string {
  if (order.orderStatus === "collected") return order.items.every(item => item.isFilePurged) ? "Collected · files deleted" : "Collected · cleanup pending";
  if (order.orderStatus === "ready") return order.fulfillmentType === "delivery" ? "Ready for delivery" : "Ready for pickup";
  if (order.orderStatus === "printing") return "Printing now";
  return order.paymentStatus === "paid" ? "Paid · in queue" : "Payment pending";
}

export default function TrackPage() {
  const router = useRouter();
  const [number, setNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [forget, setForget] = useState<"idle" | "confirm" | "cleared" | "failed">("idle");
  const shopLink = shopWhatsappUrl("Hi VeloxPrint, I need help finding my order.");

  useEffect(() => {
    let alive = true;
    fetchMyOrders().then(found => {
      if (!alive) return;
      setOrders(found);
      try { const saved = localStorage.getItem("velox_phone"); if (saved) setPhone(saved); } catch { /* Optional preference. */ }
    })
      .catch(cause => { if (alive) setError(cause instanceof Error ? cause.message : "Could not load recent orders."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  async function recover(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError(null); setBusy(true);
    try {
      const order = await recoverOrderAccess(normalizeOrderNumber(number), phone, pin);
      router.push(`/order/${encodeURIComponent(order.orderNumber)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open that order. Check all three details.");
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4 max-w-xl mx-auto min-w-0">
      <header>
        <h1 className="font-display text-2xl font-extrabold tracking-tight inline-flex items-center gap-2"><Ticket className="size-6 text-[#4F46E5]" /> Track my order</h1>
        <p className="text-sm text-slate-500 mt-1">Open a pass saved on this device, or recover it with your order number, phone and PIN.</p>
      </header>

      <section className="space-y-2" aria-labelledby="recent-orders">
        <h2 id="recent-orders" className="font-bold text-sm">Orders saved on this device</h2>
        {loading ? <p className="flex gap-2 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" /> Loading your orders…</p>
          : !orders.length ? <p className="rounded-2xl bg-white border border-slate-200 p-4 text-sm text-slate-500">No saved orders are available here. Use the recovery form below if you ordered from another device.</p>
          : orders.map(order => (
            <Link key={order.id} href={`/order/${encodeURIComponent(order.orderNumber)}`} className="block rounded-2xl border border-slate-200 bg-white p-4 hover:border-indigo-400 transition">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="font-mono font-extrabold truncate">#{order.orderNumber}</p><p className="text-xs text-slate-500 mt-1">{order.hubName ?? "Print hub"} · {new Date(order.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p></div>
                <p className="font-mono font-bold shrink-0">{inr(order.totalAmount)}</p>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs font-bold"><span className="text-slate-600">{statusLabel(order)}</span><span className="text-indigo-600 inline-flex items-center gap-1">Open pass <ArrowRight className="size-3.5" /></span></div>
            </Link>
          ))}
        {!loading && <div className="pt-1 text-xs text-slate-600">
          {forget === "idle" && <button type="button" disabled={busy} className="font-bold underline underline-offset-4"
            onClick={() => setForget("confirm")}>Clear saved passes and contact details</button>}
          {forget === "confirm" && <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
            <p>Save your order number and PIN first. This clears passes, your contact details and your preferred shop from this browser on this site. Your orders stay with the shop. Close other open tabs on shared devices.</p>
            <div className="flex gap-3">
              <button type="button" disabled={busy} className="rounded-lg bg-slate-900 px-3 py-2 font-bold text-white" onClick={() => {
                const cleared = clearSavedPasses();
                setNumber(""); setPhone(""); setPin(""); setError(null); setOrders([]);
                setForget(cleared ? "cleared" : "failed");
              }}>Clear this browser</button>
              <button type="button" className="font-bold" onClick={() => setForget("idle")}>Cancel</button>
            </div>
          </div>}
          {forget === "cleared" && <p role="status">Saved passes and contact details cleared from this site.</p>}
          {forget === "failed" && <p role="alert">Could not verify removal. Clear this site’s data in your browser settings.</p>}
        </div>}
      </section>

      <form onSubmit={recover} className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 space-y-3">
        <h2 className="font-bold flex gap-2 items-center"><KeyRound className="size-4 text-indigo-600" /> Recover a private pickup pass</h2>
        <label className="block text-xs font-bold text-slate-600">Order number
          <input value={number} onChange={event => setNumber(event.target.value)} placeholder="e.g. VP-12345678" required autoComplete="off" maxLength={40} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-base outline-none focus:border-indigo-400" />
        </label>
        <label className="block text-xs font-bold text-slate-600">Phone number on the order
          <input value={phone} onChange={event => setPhone(event.target.value)} placeholder="Your 10-digit phone number" inputMode="tel" autoComplete="tel" required maxLength={18} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-base outline-none focus:border-indigo-400" />
        </label>
        <label className="block text-xs font-bold text-slate-600">Four-digit pickup PIN
          <input value={pin} onChange={event => setPin(event.target.value.replace(/\D/g, ""))} placeholder="••••" type="password" inputMode="numeric" autoComplete="off" pattern="[0-9]{4}" required maxLength={4} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-base font-mono outline-none focus:border-indigo-400" />
        </label>
        <button disabled={busy || pin.length !== 4 || number.trim().length < 4} className="w-full rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-3 inline-flex items-center justify-center gap-2">
          {busy ? <Loader2 className="size-5 animate-spin" /> : <Search className="size-5" />} Open my pass
        </button>
        {error && <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-sm px-3 py-2"><AlertCircle className="size-4 shrink-0 mt-0.5" /> {error}</p>}
        <p className="text-xs text-slate-500">A phone number alone cannot reveal private orders. Keep your pickup PIN safe and share it only at handover.</p>
      </form>

      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <p className="font-bold text-sm">Lost your PIN?</p>
        <p className="text-xs text-slate-500 mt-1">Contact the print hub with your order number and payment receipt so staff can help verify your order.</p>
        {shopLink && <a href={shopLink} target="_blank" rel="noreferrer" className="mt-3 inline-flex gap-1.5 rounded-xl bg-emerald-600 text-white px-3 py-2 text-xs font-bold"><MessageCircle className="size-3.5" /> Message the shop</a>}
      </section>
    </div>
  );
}
