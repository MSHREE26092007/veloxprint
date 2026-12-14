"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { motion } from "framer-motion";
import {
  Check, Clock, IndianRupee, Loader2, MapPin, Bike, Store, Lock,
  Smartphone, Printer, Flame, ShieldOff, ArrowLeft, Copy, CheckCheck, Timer, MessageCircle,
} from "lucide-react";
import Link from "next/link";
import { fetchOrder, markPaid } from "@/lib/api";
import { orderShareText, whatsappNumber } from "@/lib/customer";
import { createClient } from "@/lib/supabase/client";
import { inr, inrShort, upiIntent, BINDING_LABELS, PAPER_LABELS } from "@/lib/pricing";
import type { Order } from "@/types/print";

const STEPS = [
  { key: "uploaded", label: "Uploaded", sub: "Files received securely" },
  { key: "paid", label: "Paid", sub: "Payment confirmed" },
  { key: "printing", label: "Printing Now", sub: "On the press" },
  { key: "ready", label: "Ready for Pickup", sub: "Come to the counter" },
  { key: "collected", label: "Collected & Purged", sub: "Files wiped from server" },
] as const;

function useCountdown(startedAt: number | null, seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    if (startedAt === null) return;
    const tick = () => setLeft(Math.max(0, seconds - Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [startedAt, seconds]);
  return left;
}

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

export default function OrderClient({ params }: { params: Promise<{ orderNumber: string }> }) {
  const { orderNumber } = use(params);
  const [order, setOrder] = useState<Order | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [collectedAt, setCollectedAt] = useState<number | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const o = await fetchOrder(orderNumber);
        if (!alive) return;
        setOrder(o); setLoading(false);
        if (o.orderStatus === "collected") setCollectedAt(Date.now());
        const url = await QRCode.toDataURL(`VELOXPRINT|${o.orderNumber}|${o.pickupPin}|${o.id}`, { width: 360, margin: 1, color: { dark: "#0F172A" } }).catch(() => null);
        if (alive) setQr(url);
      } catch { if (alive) setLoading(false); }
    })();

    const t = setInterval(async () => {
      try {
        const o = await fetchOrder(orderNumber);
        if (!alive) return;
        setOrder(prev => {
          if (prev?.orderStatus !== "collected" && o.orderStatus === "collected") setCollectedAt(Date.now());
          return prev?.orderStatus !== o.orderStatus || prev?.paymentStatus !== o.paymentStatus ? o : prev;
        });
      } catch {}
    }, 2000);
    pollRef.current = t;

    const sb = createClient();
    let channel: ReturnType<NonNullable<typeof sb>["channel"]> | null = null;
    if (sb) {
      channel = sb.channel(`order-${orderNumber}`)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders" }, async () => {
          const o = await fetchOrder(orderNumber); if (alive) setOrder(o);
        }).subscribe();
    }
    return () => {
      alive = false;
      if (pollRef.current) clearInterval(pollRef.current);
      if (sb && channel) sb.removeChannel(channel);
    };
  }, [orderNumber]);

  const stepIdx = useMemo(() => {
    if (!order) return -1;
    if (order.orderStatus === "collected") return 4;
    if (order.orderStatus === "ready") return 3;
    if (order.orderStatus === "printing") return 2;
    return order.paymentStatus === "paid" ? 1 : 0;
  }, [order]);

  const purgeLeft = useCountdown(collectedAt, 15 * 60);
  const allPurged = order ? order.items.every(i => i.isFilePurged) : false;

  async function confirmPaid() {
    if (!order || paying) return;
    setPaying(true);
    try { setOrder(await markPaid(order.id)); } catch {}
    setPaying(false);
  }

  function copyPin() {
    if (!order) return;
    navigator.clipboard?.writeText(order.pickupPin);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (loading) return <div className="grid place-items-center py-24 text-slate-400"><Loader2 className="size-8 animate-spin" /></div>;
  if (!order) return (
    <div className="rounded-2xl bg-white border border-[#E2E8F0] p-8 text-center">
      <p className="font-display font-extrabold text-lg">Order not found</p>
      <p className="text-sm text-slate-500 mt-1">No order <span className="font-mono font-bold">{orderNumber}</span>. Place a new order — it appears instantly in the shop queue.</p>
      <Link href="/" className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#4F46E5] text-white px-4 py-2.5 text-sm font-bold">
        <ArrowLeft className="size-4" /> Start a new order
      </Link>
    </div>
  );

  const paid = order.paymentStatus === "paid";
  const upiLink = upiIntent(order.totalAmount, `VeloxPrint ${order.orderNumber}`, process.env.NEXT_PUBLIC_UPI_ID);
  const statusBadge =
    order.orderStatus === "collected" ? { text: "COLLECTED", cls: "bg-slate-900 text-white" }
    : order.orderStatus === "ready" ? { text: "READY", cls: "bg-[#10B981] text-white" }
    : order.orderStatus === "printing" ? { text: "PRINTING", cls: "bg-[#4F46E5] text-white" }
    : paid ? { text: "PAID", cls: "bg-[#10B981]/10 text-emerald-700 border border-emerald-300" }
    : { text: "UNPAID", cls: "bg-amber-100 text-amber-800 border border-amber-300" };

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900">
          <ArrowLeft className="size-3.5" /> New order
        </Link>
        <p className="text-[11px] font-bold text-slate-400 inline-flex items-center gap-1.5">
          <span className="relative grid place-items-center">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span className="absolute size-1.5 rounded-full bg-emerald-500 dot-ping" />
          </span> Live updates
        </p>
      </div>

      {/* Boarding-pass ticket */}
      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
        className="relative rounded-3xl bg-white border border-[#E2E8F0] shadow-lg shadow-slate-200/60 overflow-hidden min-w-0">
        <div className="bg-gradient-to-r from-[#4F46E5] to-violet-600 text-white px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-indigo-200">Pickup pass</p>
              <p className="font-mono text-xl font-extrabold mt-0.5 truncate">#{order.orderNumber}</p>
              <p className="text-xs text-indigo-100 inline-flex items-center gap-1.5 mt-1 min-w-0">
                {order.fulfillmentType === "pickup"
                  ? <><Store className="size-3.5 shrink-0" /> <span className="truncate">{order.hubName ?? "Print hub"}</span></>
                  : <><Bike className="size-3.5 shrink-0" /> <span className="truncate">{order.deliveryAddress}</span></>}
              </p>
            </div>
            <span className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-extrabold tracking-wide ${statusBadge.cls}`}>{statusBadge.text}</span>
          </div>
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
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">
                {order.fulfillmentType === "delivery" ? "Delivery secret code — give this to the agent" : "Your pickup secret code"}
              </p>
              {paid ? (
                <button type="button" onClick={copyPin} className="group inline-flex items-center gap-2 mt-1" aria-label="Copy secret code">
                  <span className="font-mono text-5xl sm:text-6xl font-extrabold tracking-[0.18em] text-slate-900">
                    {order.pickupPin.split("").join(" ")}
                  </span>
                  {copied ? <CheckCheck className="size-5 text-emerald-600" /> : <Copy className="size-5 text-slate-300 group-hover:text-slate-500 transition" />}
                </button>
              ) : (
                <p className="mt-2 text-slate-400 font-semibold inline-flex items-center gap-2"><Lock className="size-5" /> Code unlocks after payment</p>
              )}
              <p className="mt-2 text-xs text-slate-500">
                {order.fulfillmentType === "delivery"
                  ? "Tell this code only to your delivery agent. They enter it on the site to confirm you received the right order — wrong codes lock after 3 tries."
                  : "Show this code (or QR) at the counter. The shop enters it on the site to hand over your prints — never share it with strangers."}
              </p>
              <div className="mt-3 flex flex-wrap justify-center sm:justify-start gap-2">
                <a href={`https://wa.me/${whatsappNumber(order.customerPhone)}?text=${encodeURIComponent(orderShareText({ ...order, pickupPin: paid ? order.pickupPin : undefined }))}`}
                  target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] hover:bg-emerald-600 text-white px-3.5 py-2 text-xs font-bold transition">
                  <MessageCircle className="size-3.5" /> Send to my WhatsApp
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
            <div className="shrink-0">
              {qr ? <img src={qr} alt={`QR code for order ${order.orderNumber}`} className="size-36 rounded-2xl border border-[#E2E8F0] bg-white p-1.5" />
                : <div className="size-36 grid place-items-center rounded-2xl bg-slate-100 text-slate-400 text-[10px]">QR unavailable</div>}
            </div>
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
        </div>
      </motion.section>

      {/* Payment */}
      {!paid && (
        <section className="rounded-2xl bg-white border border-amber-200 shadow-sm p-4 space-y-3">
          <h2 className="font-display font-extrabold inline-flex items-center gap-2"><Smartphone className="size-5 text-amber-600" /> Complete payment to start printing</h2>
          <p className="text-sm text-slate-600">Pay <strong className="font-mono">{inr(order.totalAmount)}</strong> with any UPI app. After paying, tap confirm — live deployments confirm via PSP webhook.</p>
          <div className="flex flex-col sm:flex-row gap-2">
            <a href={upiLink} className="flex-1 rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2">
              <IndianRupee className="size-5" /> Pay {inrShort(order.totalAmount)} via UPI
            </a>
            <button onClick={confirmPaid} disabled={paying}
              className="flex-1 rounded-2xl border-2 border-[#10B981] bg-emerald-50 text-emerald-700 font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-50">
              {paying ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />} I've paid
            </button>
          </div>
        </section>
      )}

      {/* 5-step stepper */}
      <section className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4">
        <h2 className="font-display font-extrabold inline-flex items-center gap-2 mb-4"><Flame className="size-5 text-[#4F46E5]" /> Live progress</h2>
        <ol className="relative">
          {STEPS.map((s, i) => {
            const done = i < stepIdx, current = i === stepIdx;
            const isPrinting = current && s.key === "printing";
            const isReady = current && s.key === "ready";
            return (
              <li key={s.key} className="relative flex gap-3 pb-6 last:pb-0 min-w-0">
                {i < STEPS.length - 1 && (
                  <span className={`absolute left-[15px] top-8 bottom-0 w-0.5 ${done ? "bg-[#10B981]" : "bg-slate-200"}`} />
                )}
                <span className={`relative z-10 grid place-items-center size-8 rounded-full border-2 shrink-0 transition-colors ${
                  done ? "bg-[#10B981] border-[#10B981] text-white"
                  : current ? (isReady ? "bg-[#10B981] border-[#10B981] text-white pulse-ready" : "bg-[#4F46E5] border-[#4F46E5] text-white pulse-printing")
                  : "bg-white border-slate-200 text-slate-300"}`}>
                  {done ? <Check className="size-4" /> : current ? (s.key === "collected" ? <ShieldOff className="size-4" /> : <Printer className="size-4" />) : <Clock className="size-4" />}
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className={`text-sm font-bold ${done || current ? "text-slate-900" : "text-slate-400"}`}>{s.label}</p>
                  <p className="text-[11px] text-slate-500">{s.sub}</p>
                  {isPrinting && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-indigo-50 text-[#4F46E5] border border-indigo-200 px-2 py-0.5 text-[10px] font-bold">Press running…</span>}
                  {isReady && <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-emerald-600 text-white px-2 py-0.5 text-[10px] font-bold"><MapPin className="size-3" /> Collect now</span>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {/* Purge / privacy banner */}
      {order.orderStatus === "collected" ? (
        allPurged ? (
          <div className="rounded-2xl border border-slate-900 bg-slate-900 text-white p-4 flex items-start gap-3">
            <span className="grid place-items-center size-9 rounded-xl bg-emerald-500/20 text-emerald-400 shrink-0"><ShieldOff className="size-5" /></span>
            <div>
              <p className="font-bold text-sm">All files permanently wiped from server</p>
              <p className="text-[11px] text-slate-300 mt-0.5">Your documents are gone from storage. Nothing is retained.</p>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 flex items-center gap-3">
            <Timer className="size-5 text-[#4F46E5] shrink-0" />
            <div className="flex-1">
              <p className="font-bold text-sm text-indigo-900">Auto-purge in progress</p>
              <p className="text-[11px] text-indigo-600">Files wipe automatically when the timer ends.</p>
            </div>
            <span className="font-mono text-xl font-extrabold text-indigo-900">{mmss(purgeLeft)}</span>
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex items-start gap-3">
          <Lock className="size-5 text-[#10B981] shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-sm">Encrypted at rest · auto-deleted 15m after pickup</p>
            <p className="text-[11px] text-slate-500 mt-0.5">Files are stored privately and permanently deleted on handover.</p>
          </div>
        </div>
      )}
    </div>
  );
}
