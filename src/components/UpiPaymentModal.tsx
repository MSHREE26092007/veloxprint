"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { motion } from "framer-motion";
import { X, Copy, Check, Loader2, IndianRupee, ShieldCheck } from "lucide-react";
import { inr, upiIntent } from "@/lib/pricing";
import type { Order } from "@/types/print";

interface Props {
  order: Order;
  onClose: () => void;
  onConfirmed: (order: Order) => void;
}

/** UPI payment modal: scannable QR + copyable VPA + confirm hook. */
export function UpiPaymentModal({ order, onClose, onConfirmed }: Props) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const vpa = process.env.NEXT_PUBLIC_UPI_ID || "veloxprint@upi";
  const link = upiIntent(order.totalAmount, `VeloxPrint ${order.orderNumber}`, vpa);

  useEffect(() => {
    QRCode.toDataURL(link, { width: 360, margin: 1, color: { dark: "#0F172A" } })
      .then(setQr).catch(() => setQr(null));
  }, [link]);

  async function confirm() {
    if (confirming) return;
    setConfirming(true);
    try {
      const res = await fetch("/api/orders/verify-upi", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, paymentRef: `UPI-${Date.now().toString(36).toUpperCase()}` }),
      });
      if (!res.ok) throw new Error("confirm failed");
      onConfirmed(await res.json());
    } catch {
      setConfirming(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button aria-label="Close payment" className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm cursor-default" onClick={onClose} />
      <motion.div role="dialog" aria-modal="true" aria-label="Pay via UPI"
        initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}
        className="relative w-full max-w-sm rounded-3xl bg-white border border-[#E2E8F0] shadow-2xl p-5 text-center">
        <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 grid place-items-center size-8 rounded-full hover:bg-slate-100 text-slate-500">
          <X className="size-4.5" />
        </button>
        <p className="text-[11px] font-bold uppercase tracking-widest text-slate-400">Pay via UPI</p>
        <p className="mt-1"><span className="font-mono text-3xl font-extrabold">{inr(order.totalAmount)}</span></p>
        <p className="text-xs text-slate-500 mt-0.5">Order <span className="font-mono font-bold text-slate-700">#{order.orderNumber}</span> · scan with any UPI app</p>

        <div className="mx-auto mt-4 size-52 rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 grid place-items-center p-2">
          {qr ? <img src={qr} alt="UPI payment QR code" className="size-full rounded-lg bg-white p-1" />
            : <Loader2 className="size-6 animate-spin text-indigo-400" />}
        </div>

        <button type="button" onClick={() => { navigator.clipboard?.writeText(vpa); setCopied(true); setTimeout(() => setCopied(false), 1600); }}
          className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-mono font-bold text-slate-700">
          {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
          {copied ? "Copied!" : vpa}
        </button>

        <div className="mt-4 space-y-2">
          <a href={link} className="w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2 transition">
            <IndianRupee className="size-5" /> Open UPI app
          </a>
          <button onClick={confirm} disabled={confirming}
            className="w-full rounded-2xl border-2 border-[#10B981] text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-60 transition">
            {confirming ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />}
            {confirming ? "Confirming…" : "Confirm UPI Payment"}
          </button>
        </div>
        <p className="mt-3 text-[11px] text-slate-400 inline-flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-emerald-600" /> Files auto-deleted 15m after pickup · verified server-side
        </p>
      </motion.div>
    </div>
  );
}
