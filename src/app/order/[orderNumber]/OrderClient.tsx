"use client";

import { use, useEffect, useState } from "react";
import QRCode from "qrcode";
import { motion } from "framer-motion";
import {
  IndianRupee, Loader2, Bike, Store, Lock,
  ShieldOff, ArrowLeft, Copy, CheckCheck, Timer, MessageCircle, AlertCircle, KeyRound,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { ApiError, fetchOrder, recoverOrderAccess } from "@/lib/api";
import { orderShareText, shopWhatsappUrl, whatsappUrl } from "@/lib/customer";
import { UpiPaymentModal } from "@/components/UpiPaymentModal";
import { inr, inrShort, BINDING_LABELS, PAPER_LABELS } from "@/lib/pricing";
import { ReadyChime } from "@/components/ReadyChime";
import { ReceiptButton } from "@/components/ReceiptButton";
import { OrderJourney } from "@/components/journey/OrderJourney";
import type { Order } from "@/types/print";

export default function OrderClient({ params }: { params: Promise<{ orderNumber: string }> }) {
  const { orderNumber } = use(params);
  const [order, setOrder] = useState<Order | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryPhone, setRecoveryPhone] = useState("");
  const [recoveryPin, setRecoveryPin] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    // The payment dialog runs its own live check while open.
    if (paymentOpen) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const current = await fetchOrder(orderNumber);
        if (!alive) return;
        setOrder(current); setError(null);
      } catch (cause) {
        if (!alive) return;
        if (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) {
          setOrder(null); setQr(null); setPaymentOpen(false);
        }
        setError(cause instanceof Error ? cause.message : "Could not refresh this order.");
      } finally {
        if (alive) { setLoading(false); timer = setTimeout(refresh, 5000); }
      }
    };
    void refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [orderNumber, refreshKey, paymentOpen]);

  useEffect(() => {
    let alive = true;
    if (!order?.pickupPin) return;
    QRCode.toDataURL(`VELOXPRINT|${order.orderNumber}|${order.pickupPin}|${order.id}`, { width: 360, margin: 1, color: { dark: "#0F172A" } })
      .then(url => { if (alive) setQr(url); }).catch(() => { if (alive) setQr(null); });
    return () => { alive = false; };
  }, [order?.id, order?.orderNumber, order?.pickupPin]);

  async function recover(event: React.FormEvent) {
    event.preventDefault();
    if (recovering) return;
    setRecovering(true); setError(null);
    try {
      const restored = await recoverOrderAccess(orderNumber, recoveryPhone, recoveryPin);
      setOrder(restored); setRecoveryPin(""); setRefreshKey(key => key + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not restore this pass.");
    } finally { setRecovering(false); }
  }

  const allPurged = order ? order.items.every(item => item.isFilePurged) : false;
  async function copyPin() {
    if (!order?.pickupPin) return;
    try {
      await navigator.clipboard.writeText(order.pickupPin);
      setCopied(true); setTimeout(() => setCopied(false), 1500);
    } catch { setError("Copy is unavailable. Please note the four digits shown on your pass."); }
  }
  if (loading) return <div className="grid place-items-center py-24 text-slate-400"><Loader2 className="size-8 animate-spin" /></div>;
  if (!order) return (
    <section className="mx-auto max-w-md rounded-2xl bg-white border border-[#E2E8F0] p-6 space-y-4">
      <h1 className="font-display font-extrabold text-xl flex items-center gap-2"><KeyRound className="size-5 text-indigo-600" /> Open your private pickup pass</h1>
      <p className="text-sm text-slate-500">For order <span className="font-mono font-bold">{orderNumber}</span>, enter the phone number and four-digit PIN saved when you placed it.</p>
      <form onSubmit={recover} className="space-y-3">
        <label className="block text-xs font-bold text-slate-600">Order phone number
          <input value={recoveryPhone} onChange={event => setRecoveryPhone(event.target.value)} inputMode="tel" autoComplete="tel" required maxLength={18} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-base" />
        </label>
        <label className="block text-xs font-bold text-slate-600">Pickup PIN
          <input type="password" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={recoveryPin} onChange={event => setRecoveryPin(event.target.value.replace(/\D/g, ""))} required autoComplete="off" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-3 text-base font-mono" />
        </label>
        {error && <p role="alert" className="text-sm text-amber-800">{error}</p>}
        <button disabled={recovering || recoveryPin.length !== 4} className="w-full rounded-xl bg-indigo-600 text-white font-bold px-4 py-3 disabled:opacity-50">{recovering ? "Opening…" : "Open pass"}</button>
      </form>
      <p className="text-xs text-slate-500">Lost the PIN? Contact the shop with your order number. A phone number alone cannot open a private order.</p>
      <Link href="/track" className="inline-flex gap-1.5 text-sm font-bold text-indigo-600"><ArrowLeft className="size-4" /> Orders saved on this device</Link>
    </section>
  );

  const paid = order.paymentStatus === "paid";
  const delivery = order.fulfillmentType === "delivery";
  const message = orderShareText(order);
  const shopLink = shopWhatsappUrl(message);
  const statusBadge =
    order.orderStatus === "collected" ? { text: delivery ? "DELIVERED" : "COLLECTED", cls: "bg-slate-900 text-white" }
    : order.orderStatus === "ready" ? { text: "READY", cls: "bg-[#10B981] text-white" }
    : order.orderStatus === "printing" ? { text: "PRINTING", cls: "bg-[#4F46E5] text-white" }
    : paid ? { text: "PAID", cls: "bg-[#10B981]/10 text-emerald-700 border border-emerald-300" }
    : order.upiProof ? { text: "IN REVIEW", cls: "bg-amber-100 text-amber-800 border border-amber-300" }
    : { text: "UNPAID", cls: "bg-amber-100 text-amber-800 border border-amber-300" };

  return (
    <div className="space-y-4 min-w-0">
      {error && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 flex gap-2"><AlertCircle className="size-4 shrink-0" /> {error} Your last loaded status is shown below.</p>}
      <div className="flex items-center justify-between gap-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900">
          <ArrowLeft className="size-3.5" /> New order
        </Link>
        <p className="text-[11px] font-bold text-slate-400 inline-flex items-center gap-1.5">
          <span className="relative grid place-items-center">
            <span className={`size-1.5 rounded-full ${error ? "bg-amber-500" : "bg-emerald-500"}`} />
            {!error && <span className="absolute size-1.5 rounded-full bg-emerald-500 dot-ping motion-reduce:hidden" />}
          </span> {error ? "Updates paused · retrying" : "Live updates"}
        </p>
      </div>

      <OrderJourney order={order} />
      {!paid && (
        <button type="button" onClick={() => setPaymentOpen(true)} className="w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2">
          <IndianRupee className="size-5" /> {order.upiProof ? "View UPI submission" : "Payment options"} · {inrShort(order.totalAmount)}
        </button>
      )}

      <ReadyChime key={order.id} status={order.orderStatus} />

      {/* Boarding-pass ticket */}
      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
        className="relative rounded-3xl bg-white border border-[#E2E8F0] shadow-lg shadow-slate-200/60 overflow-hidden min-w-0">
        <div className="bg-gradient-to-r from-[#4F46E5] to-violet-600 text-white px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-indigo-200">{delivery ? "Delivery" : "Pickup"} pass</p>
              <p className="font-mono text-base min-[375px]:text-xl font-extrabold mt-0.5">#{order.orderNumber}</p>
            </div>
            <span className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-extrabold tracking-wide ${statusBadge.cls}`}>{statusBadge.text}</span>
          </div>
          <p className="mt-1 flex items-start gap-1.5 text-xs leading-relaxed text-indigo-100">
            {delivery ? <Bike className="mt-0.5 size-3.5 shrink-0" /> : <Store className="mt-0.5 size-3.5 shrink-0" />}
            <span className="wrap-anywhere">{delivery ? order.deliveryAddress : order.hubName ?? "Print hub"}</span>
          </p>
        </div>

        {/* Perforation */}
        <div className="relative h-6 bg-white">
          <span className="absolute -left-3 top-0 size-6 rounded-full bg-[#F8FAFC] border border-[#E2E8F0]" />
          <span className="absolute -right-3 top-0 size-6 rounded-full bg-[#F8FAFC] border border-[#E2E8F0]" />
          <div className="absolute inset-x-6 top-1/2 border-t-2 border-dashed border-slate-200" />
        </div>

        <div className="px-5 pb-5">
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="flex-1 w-full text-center sm:text-left">
              {order.orderStatus !== "collected" && <>
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                  {delivery ? "Your delivery PIN" : "Your pickup secret code"}
                </p>
                {order.pickupPin ? (
                  <button type="button" onClick={copyPin} className="group inline-flex items-center gap-2 mt-1" aria-label="Copy secret code">
                    <span className="whitespace-nowrap font-mono text-4xl min-[390px]:text-5xl sm:text-6xl font-extrabold tracking-[0.12em] text-slate-900">
                      {order.pickupPin.split("").join(" ")}
                    </span>
                    {copied ? <CheckCheck className="size-5 text-emerald-600" /> : <Copy className="size-5 text-slate-300 group-hover:text-slate-500 transition" />}
                  </button>
                ) : (
                  <p className="mt-2 text-slate-400 font-semibold inline-flex items-center gap-2"><Lock className="size-5" /> PIN visible only on the customer’s private pass</p>
                )}
                <p className="mt-2 text-xs text-slate-500">
                  {delivery
                    ? "Give the agent this PIN only when you receive your prints. Three incorrect attempts lock handover."
                    : "Show this code (or QR) at the counter. The shop enters it on the site to hand over your prints — never share it with strangers."}
                </p>
              </>}
              <div className="mt-3 flex flex-wrap justify-center sm:justify-start gap-2">
                <a href={shopLink || whatsappUrl(null, message)}
                  target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] hover:bg-emerald-600 text-white px-3.5 py-2 text-xs font-bold transition">
                  <MessageCircle className="size-3.5" /> {shopLink ? "Message shop" : "Share via WhatsApp"}
                </a>
                <a href="/track" className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3.5 py-2 text-xs font-bold text-slate-600 hover:border-indigo-300 transition">
                  Find later via Track
                </a>
              </div>
              <div className="mt-3 inline-flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                <span><strong className="text-slate-800">{order.customerName}</strong></span>
                <span className="font-mono">{order.customerPhone}</span>
                <span className="font-mono font-bold text-slate-800">{inr(order.totalAmount)}</span>
              </div>
            </div>
            {order.orderStatus !== "collected" && <div className="shrink-0">
              {qr ? <Image unoptimized width={144} height={144} src={qr} alt={`QR code for order ${order.orderNumber}`} className="size-36 rounded-2xl border border-[#E2E8F0] bg-white p-1.5" />
                : <div className="size-36 grid place-items-center rounded-2xl bg-slate-100 text-slate-400 text-[10px]">QR unavailable</div>}
            </div>}
          </div>

          {/* Items */}
          <div className="mt-4 space-y-1.5">
            {order.items.map(it => (
              <div key={it.id} className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 min-w-0">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold">{it.fileName}</span>
                  <span className="block text-[10px] text-slate-500 truncate">
                    {it.detectedPages}p · {it.pageRange === "all" ? "all" : it.pageRange} · {it.copies}× · {PAPER_LABELS[it.paperType]} · {BINDING_LABELS[it.binding]}
                  </span>
                </span>
                <span className="flex gap-1 shrink-0">
                  <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${it.colorMode === "color" ? "badge-color" : "bg-slate-200 text-slate-700"}`}>{it.colorMode === "color" ? "COLOR" : "B&W"}</span>
                  <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">{it.sides === "double" ? "DUPLEX" : "SINGLE"}</span>
                  {it.isFilePurged && <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-red-100 text-red-700">PURGED</span>}
                </span>
              </div>
            ))}
          </div>
          <ReceiptButton order={order} />
        </div>
      </motion.section>

      {/* Purge / privacy banner */}
      {order.orderStatus === "collected" ? (
        allPurged ? (
          <div className="rounded-2xl border border-slate-900 bg-slate-900 text-white p-4 flex items-start gap-3">
            <span className="grid place-items-center size-9 rounded-xl bg-emerald-500/20 text-emerald-400 shrink-0"><ShieldOff className="size-5" /></span>
            <div>
              <p className="font-bold text-sm">Uploaded files deleted from print storage</p>
              <p className="text-[11px] text-slate-300 mt-0.5">Uploaded document files have been deleted. Order details remain available for your receipt.</p>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 flex items-center gap-3">
            <Timer className="size-5 text-[#4F46E5] shrink-0" />
            <div className="flex-1">
              <p className="font-bold text-sm text-indigo-900">Auto-purge in progress</p>
              <p className="text-[11px] text-indigo-600">Document cleanup is pending. The shop can retry deletion; this status refreshes automatically.</p>
            </div>
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex items-start gap-3">
          <Lock className="size-5 text-[#10B981] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Private documents · deleted after handover</p>
            <p className="text-[11px] text-slate-500 mt-0.5">Only authorized staff can open your files. Save your order number and PIN to reopen this pass.</p>
          </div>
        </div>
      )}
      {paymentOpen && !paid && <UpiPaymentModal order={order} onProofSubmitted={setOrder} onClose={() => setPaymentOpen(false)} onConfirmed={updated => { setOrder(updated); setPaymentOpen(false); setRefreshKey(key => key + 1); }} />}
    </div>
  );
}

