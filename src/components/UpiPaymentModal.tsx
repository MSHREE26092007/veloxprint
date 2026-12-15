"use client";
import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { motion } from "framer-motion";
import { X, Copy, Check, Loader2, IndianRupee, ShieldCheck, Store, RefreshCw } from "lucide-react";
import { inr, upiIntent } from "@/lib/pricing";
import { fetchOrder } from "@/lib/api";
import { checkPayment, fetchPaymentConfig, launchCheckout } from "@/lib/payments";
import type { Order } from "@/types/print";
import type { PaymentConfig } from "@/types/payments";

interface Props {
  order: Order;
  onClose: () => void;
  onConfirmed: (order: Order) => void;
}

/** Online checkout is server-verified. Cash and direct UPI require the shop's confirmation. */
export function UpiPaymentModal({ order, onClose, onConfirmed }: Props) {
  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const confirmed = useRef(false);
  const callbacks = useRef({ onConfirmed, onClose });
  useEffect(() => { callbacks.current = { onConfirmed, onClose }; }, [onConfirmed, onClose]);
  const link = config?.upiId ? upiIntent(order.totalAmount, `VeloxPrint ${order.orderNumber}`, config.upiId) : null;

  useEffect(() => {
    alive.current = true;
    fetchPaymentConfig().then(value => { if (alive.current) setConfig(value); })
      .catch(() => { if (alive.current) setError("Payment options could not load. You can pay at the shop counter or try again."); });
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") callbacks.current.onClose();
      if (event.key !== "Tab") return;
      const elements = dialog.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])");
      if (!elements?.length) return;
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keydown);
    return () => { alive.current = false; document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, []);

  useEffect(() => {
    if (!link) return;
    let active = true;
    QRCode.toDataURL(link, { width: 360, margin: 1, color: { dark: "#0F172A" } })
      .then(value => { if (active) setQr(value); })
      .catch(() => { if (active) setError("Could not generate the QR code. Open your UPI app using the button below."); });
    return () => { active = false; };
  }, [link]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      fetchOrder(order.id).then(updated => {
        if (alive.current && !confirmed.current && updated.paymentStatus === "paid") {
          confirmed.current = true;
          callbacks.current.onConfirmed(updated);
        }
      }).catch(() => { /* Manual refresh presents errors; polling retries quietly. */ });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [order.id]);

  async function updatePayment(action: "pay" | "check") {
    if (busy || !config) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const updated = action === "pay" ? await launchCheckout(order)
        : config.provider === "razorpay" ? await checkPayment(order) : await fetchOrder(order.id);
      if (!alive.current) return;
      if (updated.paymentStatus === "paid") {
        if (!confirmed.current) { confirmed.current = true; callbacks.current.onConfirmed(updated); }
      } else {
        setMessage(config.provider === "razorpay"
          ? "Payment is still pending. If money was debited, wait for confirmation and check again before paying."
          : "The shop has not confirmed payment yet. Show the payment reference at the counter.");
      }
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "Unable to check payment. Please try again.");
    } finally { if (alive.current) setBusy(false); }
  }

  async function copyVpa() {
    if (!config?.upiId) return;
    try {
      await navigator.clipboard.writeText(config.upiId);
      setCopied(true);
      window.setTimeout(() => { if (alive.current) setCopied(false); }, 1600);
    } catch { setError("Copy is unavailable. Please copy the UPI ID shown above manually."); }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button aria-label="Close payment" className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm cursor-default" onClick={onClose} />
      <motion.div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="payment-title"
        initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10 }}
        className="relative w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-3xl bg-white border border-[#E2E8F0] shadow-2xl p-5 text-center focus:outline-none">
        <button onClick={onClose} aria-label="Close" className="absolute top-3 right-3 grid place-items-center size-8 rounded-full hover:bg-slate-100 text-slate-500">
          <X className="size-4.5" />
        </button>
        <h2 id="payment-title" className="text-[11px] font-bold uppercase tracking-widest text-slate-400">Complete payment</h2>
        <p className="mt-1 font-mono text-3xl font-extrabold">{inr(order.totalAmount)}</p>
        <p className="text-xs text-slate-500 mt-0.5">Order <span className="font-mono font-bold text-slate-700">#{order.orderNumber}</span></p>

        {config?.testMode && config.onlineAvailable && <p className="mt-3 rounded-xl bg-amber-50 p-2 text-xs font-bold text-amber-800">Test payment mode — no real money is collected.</p>}
        {!config && !error && <Loader2 aria-label="Loading payment options" className="mx-auto mt-5 size-6 animate-spin text-indigo-500" />}
        {config?.onlineAvailable && (
          <button type="button" onClick={() => updatePayment("pay")} disabled={busy}
            className="mt-5 w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {busy ? <Loader2 className="size-5 animate-spin" /> : <IndianRupee className="size-5" />}
            Pay securely online
          </button>
        )}

        {link && (
          <>
            <div className="mx-auto mt-4 size-52 rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 grid place-items-center p-2">
              {qr ? (
                // A locally generated data URL does not need image optimization.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} width={208} height={208} alt="Merchant UPI payment QR code" className="size-full rounded-lg bg-white p-1" />
              ) : <Loader2 className="size-6 animate-spin text-indigo-400" />}
            </div>
            <button type="button" onClick={copyVpa}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-slate-100 hover:bg-slate-200 px-3 py-1.5 text-xs font-mono font-bold text-slate-700">
              {copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
              {copied ? "Copied!" : config?.upiId}
            </button>
            <a href={link} className="mt-3 w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2">
              <IndianRupee className="size-5" /> Open UPI app
            </a>
            <p className="mt-2 text-xs text-slate-500">The shop checks direct UPI transfers before confirming payment.</p>
          </>
        )}

        <div className="mt-4 rounded-2xl bg-slate-50 border border-slate-200 p-3 text-left">
          <p className="inline-flex items-center gap-2 text-sm font-bold text-slate-800"><Store className="size-4" /> Pay at the shop counter</p>
          <p className="mt-1 text-xs text-slate-600">Your order is saved. Quote <strong>{order.orderNumber}</strong> at the counter; printing starts after the shop confirms payment.</p>
        </div>
        <button type="button" onClick={() => updatePayment("check")} disabled={busy || !config}
          className="mt-3 w-full rounded-2xl border-2 border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-60">
          {busy ? <Loader2 className="size-5 animate-spin" /> : <RefreshCw className="size-4" />} Check payment status
        </button>
        {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        {message && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{message}</p>}
        <p className="mt-3 text-[11px] text-slate-500 inline-flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-emerald-600" /> Payment status is verified by the server or shop.
        </p>
      </motion.div>
    </div>
  );
}

