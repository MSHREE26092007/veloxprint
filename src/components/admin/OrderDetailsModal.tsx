"use client";

import { Download, FileText, Loader2, ShieldCheck } from "lucide-react";
import { BINDING_LABELS, PAPER_LABELS, inr } from "@/lib/pricing";
import type { Order } from "@/types/print";
import { AdminDialog } from "./AdminDialog";

export function orderStage(order: Order): string {
  if (order.orderStatus === "collected") return "Collected";
  if (order.paymentStatus !== "paid") return order.upiProof ? "UPI proof received" : "Awaiting payment";
  if (order.orderStatus === "queued") return "Awaiting print approval";
  if (order.orderStatus === "printing") return "Printing";
  return "Ready for handover";
}

export function OrderDetailsModal({ order, onClose, onDownload, downloadId, error }: {
  order: Order; onClose: () => void; onDownload: (itemId: string, fileName: string) => Promise<void>; downloadId: string | null; error: string | null;
}) {
  const printTotal = order.items.reduce((total, item) => total + item.itemTotal, 0);
  const otherCharges = Math.round((order.totalAmount - printTotal) * 100) / 100;
  const reference = (order.paymentRef ?? order.paymentId)?.replace(`manual:${order.id}:`, "");
  return (
    <AdminDialog label={`Order details for ${order.orderNumber}`} closeLabel="Close order details" onClose={onClose} wide>
      <h2 className="pr-10 font-display text-xl font-extrabold">Order details</h2>
      <p className="mt-1 font-mono text-sm font-bold text-indigo-600">#{order.orderNumber}</p>
      <div className="mt-4 flex flex-wrap gap-2 text-xs font-bold">
        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-700">{orderStage(order)}</span>
        <span className={`rounded-full px-2.5 py-1 ${order.paymentStatus === "paid" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{order.paymentStatus === "paid" ? "Paid" : "Payment pending"}</span>
      </div>
      <dl className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Customer</dt><dd className="mt-0.5 break-words font-semibold">{order.customerName}</dd></div>
        <div><dt className="text-xs text-slate-500">Phone</dt><dd className="mt-0.5 font-mono font-semibold">{order.customerPhone}</dd></div>
        <div><dt className="text-xs text-slate-500">Placed</dt><dd className="mt-0.5 font-semibold">{new Date(order.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })} IST</dd></div>
        <div><dt className="text-xs text-slate-500">Fulfilment</dt><dd className="mt-0.5 break-words font-semibold">{order.fulfillmentType === "delivery" ? "Delivery" : "Shop pickup"} · {order.hubName ?? "Print hub"}</dd></div>
        {order.deliveryAddress && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Delivery address</dt><dd className="mt-0.5 whitespace-pre-wrap break-words font-semibold">{order.deliveryAddress}</dd></div>}
        {order.upiProof && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Submitted UPI transaction ID · Unverified</dt><dd className="mt-0.5 break-all font-mono text-xs">{order.upiProof.transactionId}</dd></div>}
        {reference && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Payment reference</dt><dd className="mt-0.5 break-all font-mono text-xs">{reference}</dd></div>}
      </dl>
      <h3 className="mb-2 mt-5 text-sm font-bold">Documents & print instructions</h3>
      <ul className="space-y-3">
        {order.items.map(item => (
          <li key={item.id} className="rounded-2xl border border-slate-200 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <p className="flex min-w-0 items-start gap-1.5 text-sm font-bold"><FileText className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="break-all">{item.fileName}</span></p>
              <span className="shrink-0 font-mono text-sm font-bold">{inr(item.itemTotal)}</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">{item.colorMode === "color" ? "Colour" : "Black & white"} · {item.sides === "double" ? "Double-sided" : "Single-sided"} · {PAPER_LABELS[item.paperType]} · {BINDING_LABELS[item.binding]}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.copies} {item.copies === 1 ? "copy" : "copies"} · {item.orientation} orientation · Pages {item.pageRange === "all" ? `1–${item.detectedPages} (all)` : item.pageRange}</p>
            <p className="mt-1 text-[11px] text-slate-400">{item.billablePages} selected pages × {item.copies} {item.copies === 1 ? "copy" : "copies"}</p>
            {item.isFilePurged ? <p className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-slate-500"><ShieldCheck className="size-3.5" /> Document deleted</p> : (
              <button type="button" disabled={downloadId === item.id} onClick={() => void onDownload(item.id, item.fileName)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 px-2.5 py-2 text-xs font-bold text-indigo-600 transition hover:bg-indigo-50 disabled:opacity-50">
                {downloadId === item.id ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />} Download / Print
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</p>}
      <dl className="mt-4 space-y-2 border-t border-slate-200 pt-4 text-sm">
        <div className="flex items-center justify-between gap-2 text-slate-500"><dt>Printing & finishing</dt><dd className="font-mono">{inr(printTotal)}</dd></div>
        {otherCharges > 0 && <div className="flex items-center justify-between gap-2 text-slate-500"><dt>Tax & delivery charges</dt><dd className="font-mono">{inr(otherCharges)}</dd></div>}
        <div className="flex items-center justify-between gap-2 text-base font-extrabold"><dt>Total</dt><dd className="font-mono">{inr(order.totalAmount)}</dd></div>
      </dl>
    </AdminDialog>
  );
}
