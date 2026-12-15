"use client";

import { useState } from "react";
import { CircleCheck, Loader2, Wallet } from "lucide-react";
import { inr } from "@/lib/pricing";
import type { Order } from "@/types/print";
import { AdminDialog } from "./AdminDialog";

export function PaymentConfirmationModal({ order, onClose, onConfirm }: {
  order: Order; onClose: () => void; onConfirm: (reference: string) => Promise<void>;
}) {
  const [method, setMethod] = useState<"upi" | "cash">("upi");
  const [reference, setReference] = useState("");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canConfirm = verified && (method === "cash" || reference.trim().length >= 3);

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
    <AdminDialog label={`Confirm payment for ${order.orderNumber}`} closeLabel="Close payment confirmation" onClose={onClose} busy={busy}>
      <span className="grid size-11 place-items-center rounded-2xl bg-amber-50 text-amber-700"><Wallet className="size-5" /></span>
      <h2 className="mt-3 pr-8 font-display text-xl font-extrabold">Confirm payment</h2>
      <p className="mt-1 text-sm text-slate-500">Record money received for <strong className="font-mono text-slate-800">#{order.orderNumber}</strong>.</p>
      <div className="my-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <p className="text-xs font-semibold text-slate-500">Amount to verify</p>
        <p className="mt-1 font-mono text-3xl font-extrabold text-slate-950">{inr(order.totalAmount)}</p>
        <p className="mt-1 text-xs text-slate-600">{order.customerName} · {order.customerPhone}</p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-xs font-bold text-slate-600">Payment method
          <select data-dialog-autofocus value={method} disabled={busy} onChange={event => { setMethod(event.target.value as "upi" | "cash"); setVerified(false); }}
            className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100">
            <option value="upi">UPI or bank transfer</option><option value="cash">Cash</option>
          </select>
        </label>
        <label className="block text-xs font-bold text-slate-600">Payment reference{method === "cash" && <span className="font-normal text-slate-400"> (optional)</span>}
          <input value={reference} disabled={busy} onChange={event => { setReference(event.target.value); setVerified(false); }}
            required={method === "upi"} minLength={method === "upi" ? 3 : undefined} maxLength={95} autoComplete="off"
            placeholder={method === "upi" ? "UPI transaction ID / bank reference" : "Receipt number, if available"}
            className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono text-sm font-normal text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100" />
        </label>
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
