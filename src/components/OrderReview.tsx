"use client";

import { useEffect, useRef } from "react";
import { ArrowRight, Loader2, Pencil, Store } from "lucide-react";
import type { CreateOrderPayload, Hub } from "@/lib/api";
import { BINDING_LABELS, PAPER_LABELS, inr, type Bill } from "@/lib/pricing";

export interface ReviewedOrder {
  payload: CreateOrderPayload;
  hub: Hub;
  bill: Bill;
  uploads: { itemId: string; file: File }[];
}

export function OrderReview({ review, busy, changed, retryMessage, onEdit, onPlace }: {
  review: ReviewedOrder; busy: boolean; changed: boolean; retryMessage: string | null; onEdit: () => void; onPlace: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => {
      element.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  const { hub, payload, bill } = review;
  const delivery = payload.fulfillmentType === "delivery";
  return (
    <dialog ref={dialog} aria-labelledby="review-title" onCancel={event => { event.preventDefault(); if (!busy) onEdit(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[90dvh] rounded-3xl bg-white text-slate-900 shadow-2xl backdrop:bg-slate-950/60">
      <div className="space-y-4 p-5 sm:p-6">
        <h2 className="font-display text-xl font-extrabold" id="review-title">Review your order</h2>
        <div className="space-y-1 rounded-2xl bg-indigo-50 p-3 text-sm wrap-anywhere">
          <p className="flex items-start gap-2 font-bold text-indigo-900"><Store className="mt-0.5 size-4 shrink-0" />
            {delivery ? "Delivery from" : "Pickup at"} {hub.name}</p>
          <p className="text-slate-700">{delivery ? payload.deliveryAddress : hub.address}</p>
          <p className="text-xs text-slate-600">{payload.customerName} · {payload.customerPhone}</p>
        </div>
        <ul className="divide-y divide-slate-100">
          {payload.items.map(item => (
            <li key={item.id} className="flex justify-between gap-3 py-2 text-sm">
              <div className="min-w-0 wrap-anywhere">
                <p className="font-bold">{item.fileName}</p>
                <p className="mt-1 text-xs text-slate-600">{!item.pageRange || item.pageRange.toLowerCase() === "all" ? "All pages" : `Pages ${item.pageRange}`} ({item.billablePages}) · {item.copies} {item.copies === 1 ? "copy" : "copies"}</p>
                <p className="text-xs text-slate-600">{item.colorMode === "bw" ? "B&W" : "Color"} · {item.sides === "double" ? "Duplex" : "Single-sided"} · {PAPER_LABELS[item.paperType]} · {item.orientation === "auto" ? "Auto-fit" : item.orientation} · {BINDING_LABELS[item.binding]}</p>
              </div>
              <span className="font-mono font-bold">{inr(item.itemTotal)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 text-sm text-slate-600">
          <div className="flex justify-between"><dt>Printing</dt><dd>{inr(bill.subtotal - bill.bindingTotal)}</dd></div>
          <div className="flex justify-between"><dt>Finishing</dt><dd>{inr(bill.bindingTotal)}</dd></div>
          {delivery && <div className="flex justify-between"><dt>Delivery</dt><dd>{inr(bill.deliveryFee)}</dd></div>}
          {bill.gst > 0 && <div className="flex justify-between"><dt>GST</dt><dd>{inr(bill.gst)}</dd></div>}
          <div className="flex justify-between border-t border-slate-200 pt-2 font-extrabold text-slate-900"><dt>Total</dt><dd>{inr(bill.total)}</dd></div>
        </dl>
        <p className="text-xs leading-relaxed text-slate-600">Placing the order sends your files to the shop and saves a private pickup pass in this browser. You’ll choose payment next.</p>
        {changed && !retryMessage && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Prices or shop details changed. Go back and check your selection before placing your order.</p>}
      </div>
      <div className="sticky bottom-0 border-t border-slate-100 bg-white p-4">
        {retryMessage && <p role="alert" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{retryMessage}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onEdit} disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold">
            <Pencil className="size-4" /> Edit
          </button>
          <button type="button" onClick={onPlace} disabled={busy || (changed && !retryMessage)} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-3 text-sm font-bold text-white disabled:opacity-50">
            {busy ? <><Loader2 className="size-4 animate-spin" /> Placing order…</> : <>{retryMessage ? "Retry checkout" : "Place order"} <ArrowRight className="size-4" /></>}
          </button>
        </div>
      </div>
    </dialog>
  );
}
