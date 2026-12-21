"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { fetchUpiScreenshot } from "@/lib/api";
import { upiTransactionId } from "@/lib/upi-proof";
import { CircleCheck, Loader2, Wallet } from "lucide-react";
import { inr } from "@/lib/pricing";
import type { Order } from "@/types/print";
import { AdminDialog } from "./AdminDialog";

export function PaymentConfirmationModal({ order, onClose, onConfirm }: {
  order: Order; onClose: () => void; onConfirm: (reference: string) => Promise<void>;
}) {
  const [method, setMethod] = useState<"upi" | "cash">("upi");
  const proof = order.upiProof;
  const [reference, setReference] = useState(proof?.transactionId ?? "");
  const [image, setImage] = useState("");
  const [imageError, setImageError] = useState("");
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!proof?.version) return;
    const controller = new AbortController();
    let url = "";
    fetchUpiScreenshot(order.id, proof.version, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setImage(url);
    }).catch(cause => {
      if (!controller.signal.aborted) setImageError(cause instanceof Error ? cause.message : "Reopen the order to retry the screenshot.");
    });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [order.id, proof?.version]);
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canConfirm = verified && (method === "cash" || (upiTransactionId(reference) && (!proof || (image && !imageError))));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !canConfirm) return;
    setBusy(true); setError(null);
    const receipt = reference.trim();
    try { await onConfirm(method === "upi" ? `UPI:${receipt}` : receipt ? `CASH:${receipt}` : "CASH-COUNTER"); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not confirm payment. Please try again."); }
    finally { setBusy(false); }
  }

  return (
    <AdminDialog label={`Confirm payment for ${order.orderNumber}`} closeLabel="Close payment confirmation" onClose={onClose} busy={busy} wide={!!proof}>
      <span className="grid size-11 place-items-center rounded-2xl bg-amber-50 text-amber-700"><Wallet className="size-5" /></span>
      <h2 className="mt-3 pr-8 font-display text-xl font-extrabold">{proof ? "Review UPI proof" : "Confirm payment"}</h2>
      <p className="mt-1 text-sm text-slate-500">Record money received for <strong className="font-mono text-slate-800">#{order.orderNumber}</strong>.</p>
      <div className="my-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <p className="text-xs font-semibold text-slate-500">Amount to verify</p>
        <p className="mt-1 font-mono text-3xl font-extrabold text-slate-950">{inr(order.totalAmount)}</p>
        <p className="mt-1 text-xs text-slate-600">{order.customerName} · {order.customerPhone}</p>
      </div>
      {proof && (
        <section aria-label="Customer payment proof" className="mb-4 space-y-2 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3">
          <p className="text-xs font-bold text-indigo-900">Submitted UPI transaction ID · Unverified</p>
          <p className="select-all break-all font-mono text-base font-bold text-indigo-950">{proof.transactionId}</p>
          <p className="text-xs leading-relaxed text-slate-700">Match this ID and amount to a successful credit in your bank or UPI app. A screenshot alone cannot confirm payment.</p>
          {imageError ? <p role="alert" className="text-sm font-semibold text-red-700">{imageError}</p> :
            image ? <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}
              className="block w-full rounded-xl bg-white p-2 text-center text-xs font-bold text-indigo-700 ring-1 ring-indigo-100">
              <Image unoptimized src={image} alt="Customer UPI payment screenshot" width={600} height={900}
                onError={() => setImageError("Screenshot unreadable. Reopen the order to retry.")}
                className={expanded ? "mb-2 h-auto w-full" : "mb-2 h-48 w-full object-contain"} />
              {expanded ? "Collapse screenshot" : "Enlarge screenshot"}
            </button> : <p role="status" className="text-sm text-indigo-800">Loading private screenshot…</p>}
        </section>
      )}
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-xs font-bold text-slate-600">Payment method
          <select data-dialog-autofocus={proof ? undefined : true} value={method} disabled={busy} onChange={event => { setMethod(event.target.value as "upi" | "cash"); setReference(event.target.value === "upi" ? proof?.transactionId ?? "" : ""); setVerified(false); setError(null); }}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100">
            <option value="upi">UPI or bank transfer</option><option value="cash">Cash</option>
          </select>
        </label>
        <label className="block text-xs font-bold text-slate-600">Payment reference{method === "cash" && <span className="font-normal text-slate-400"> (optional)</span>}
          <input value={reference} readOnly={!!proof && method === "upi"} disabled={busy} onChange={event => { setReference(event.target.value); setVerified(false); }}
            required={method === "upi"} minLength={method === "upi" ? 6 : undefined} maxLength={method === "upi" ? 64 : 95} autoComplete="off"
            placeholder={method === "upi" ? "UPI transaction ID / bank reference" : "Receipt number, if available"}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm font-normal text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
        </label>
        {method === "upi" && reference.trim() && !upiTransactionId(reference) && <p className="text-xs text-rose-700">Use 6–64 letters, digits, hyphens or underscores.</p>}
        <p className="text-xs leading-relaxed text-slate-500">Check the transfer in the receiving bank or UPI account, or count the cash at the counter, before confirming.</p>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 text-sm font-semibold text-slate-700">
          <input type="checkbox" checked={verified} disabled={busy} onChange={event => setVerified(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-indigo-600" />
          Payment received in full
        </label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</p>}
        <button type="submit" disabled={busy || !canConfirm}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <CircleCheck className="size-4" />}
          {busy ? "Confirming payment…" : "Confirm payment received"}
        </button>
        <p className="text-center text-[11px] text-slate-400">The order will wait for your print approval after payment is confirmed.</p>
      </form>
    </AdminDialog>
  );
}
