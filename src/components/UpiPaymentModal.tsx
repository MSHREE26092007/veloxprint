"use client";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { X, ArrowRight, Loader2, IndianRupee, ShieldCheck, Store, RefreshCw, ImageUp, Clock3 } from "lucide-react";
import { inr } from "@/lib/pricing";
import { mergeProof } from "@/lib/upi-proof";
import { fetchOrder } from "@/lib/api";
import { checkPayment, fetchPaymentConfig, launchCheckout } from "@/lib/payments";
import { PrintMachine } from "./journey/PrintScene";
import { UpiProofForm } from "./UpiProofForm";
import { ManualUpiPayment } from "./ManualUpiPayment";
import type { Order } from "@/types/print";
import type { PaymentConfig } from "@/types/payments";

interface Props {
  order: Order;
  justPlaced?: boolean;
  onClose: () => void;
  onProofSubmitted: (update: ReturnType<typeof mergeProof>) => void;
  onConfirmed: (order: Order) => void;
}

/** Online checkout is server-verified. Cash and direct UPI require the shop's confirmation. */
export function UpiPaymentModal({ order, justPlaced, onClose, onConfirmed, onProofSubmitted }: Props) {
  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const confirmed = useRef(false);
  const callbacks = useRef({ onConfirmed, onClose, onProofSubmitted });
  useEffect(() => { callbacks.current = { onConfirmed, onClose, onProofSubmitted }; }, [onConfirmed, onClose, onProofSubmitted]);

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
    let cancelled = false;
    let checking = false;
    const timer = window.setInterval(() => {
      if (checking) return;
      checking = true;
      fetchOrder(order.id).then(updated => {
        if (cancelled || !alive.current || confirmed.current) return;
        if (updated.paymentStatus === "paid") {
          confirmed.current = true;
          callbacks.current.onConfirmed(updated);
        } else if (updated.upiProof && updated.upiProof.version !== order.upiProof?.version) {
          setEditing(false);
          callbacks.current.onProofSubmitted(mergeProof(order.id, order.upiProof?.version, updated.upiProof));
        }
      }).catch(() => { /* Manual refresh presents errors. */ }).finally(() => { checking = false; });
    }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [order.id, order.upiProof?.version]);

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
          : updated.upiProof ? "Your proof is awaiting shop review. Please don’t pay again."
          : "The shop has not confirmed payment yet. If you paid by UPI, send your proof here.");
      }
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "Unable to check payment. Please try again.");
    } finally { if (alive.current) setBusy(false); }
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
        {justPlaced && (
          <div className="mb-3 mr-5 flex items-center gap-3 text-left">
            <svg viewBox="18 0 218 198" aria-hidden="true" className="w-16 shrink-0"><PrintMachine stage="placed" /></svg>
            <div>
              <p className="font-display font-extrabold tracking-tight text-slate-900">Order placed</p>
              <button type="button" onClick={onClose} className="inline-flex items-center gap-1 py-1 text-xs font-bold text-indigo-700 hover:underline">
                View order journey <ArrowRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}
        <h2 id="payment-title" className="text-[11px] font-bold uppercase tracking-widest text-slate-400">{order.upiProof ? "Payment under review" : "Complete payment"}</h2>
        <p className="mt-1 font-mono text-3xl font-extrabold">{inr(order.totalAmount)}</p>
        <p className="text-xs text-slate-500 mt-0.5">Order <span className="font-mono font-bold text-slate-700">#{order.orderNumber}</span></p>

        {order.upiProof && !editing && (
          <div role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-left text-amber-950">
            <p className="flex items-center gap-2 text-sm font-bold"><Clock3 className="size-4" /> Awaiting shop review</p>
            <p className="mt-2 break-all font-mono text-xs">{order.upiProof.transactionId}</p>
            <p className="mt-2 text-xs leading-relaxed">Your screenshot was submitted. Please don’t pay again. Your pass will update when the shop confirms receipt.</p>
          </div>
        )}
        {config?.provider === "manual" && !order.razorpayOrderId && order.paymentStatus === "pending" && (
          editing ? <UpiProofForm key={order.upiProof?.version} order={order}
            onCancel={() => setEditing(false)}
            onSubmitted={proof => {
              if (!alive.current || confirmed.current) return;
              setEditing(false); setMessage(""); onProofSubmitted(mergeProof(order.id, order.upiProof?.version, proof));
              dialog.current?.scrollTo(0, 0);
            }} /> :
          <button type="button" onClick={() => { setEditing(true); setMessage(""); setError(""); }}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-2 py-3 text-sm font-bold text-indigo-800 hover:bg-indigo-100">
            <ImageUp className="size-4 shrink-0" /> {order.upiProof ? "Replace UPI proof" : "Paid by UPI? Send proof"}
          </button>
        )}
        {config?.testMode && config.onlineAvailable && <p className="mt-3 rounded-xl bg-amber-50 p-2 text-xs font-bold text-amber-800">Test payment mode — no real money is collected.</p>}
        {!config && !error && <Loader2 aria-label="Loading payment options" className="mx-auto mt-5 size-6 animate-spin text-indigo-500" />}
        {config?.onlineAvailable && (
          <button type="button" onClick={() => updatePayment("pay")} disabled={busy}
            className="mt-5 w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-60">
            {busy ? <Loader2 className="size-5 animate-spin" /> : <IndianRupee className="size-5" />}
            Pay securely online
          </button>
        )}

        {!editing && !order.upiProof && config?.upiId && <ManualUpiPayment upiId={config.upiId} payeeName={config.upiPayeeName ?? "VeloxPrint"}
          qrImage={config.upiQrImage ?? null} amount={order.totalAmount} orderNumber={order.orderNumber} />}

        {!editing && !order.upiProof && <div className="mt-4 rounded-2xl bg-slate-50 border border-slate-200 p-3 text-left">
          <p className="inline-flex items-center gap-2 text-sm font-bold text-slate-800"><Store className="size-4" /> Pay at the shop counter</p>
          <p className="mt-1 text-xs text-slate-600">Your order is saved. Quote <strong>{order.orderNumber}</strong> at the counter; printing starts after the shop confirms payment.</p>
        </div>}
        {!editing && <button type="button" onClick={() => updatePayment("check")} disabled={busy || !config}
          className="mt-3 w-full rounded-2xl border-2 border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 font-bold py-3 inline-flex items-center justify-center gap-2 disabled:opacity-60">
          {busy ? <Loader2 className="size-5 animate-spin" /> : <RefreshCw className="size-4" />} Check payment status
        </button>}
        {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
        {message && <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{message}</p>}
        <p className="mt-3 text-[11px] text-slate-500 inline-flex items-center gap-1.5">
          <ShieldCheck className="size-3.5 text-emerald-600" /> Payment status is verified by the server or shop.
        </p>
      </motion.div>
    </div>
  );
}

