"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { Order } from "@/types/print";

export function ReceiptButton({ order }: { order: Order }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (order.paymentStatus !== "paid") return null;

  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const { paymentReceipt } = await import("@/lib/receipt");
      const url = URL.createObjectURL(await paymentReceipt(order));
      const link = document.createElement("a");
      link.href = url;
      link.download = `VeloxPrint-${order.orderNumber}-receipt.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setFailed(true);
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-4">
      <button type="button" disabled={busy} onClick={download}
        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-50 px-3 text-sm font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {busy ? "Preparing receipt…" : "Download receipt (PDF)"}
      </button>
      {failed && <p role="alert" className="mt-2 text-xs text-rose-700">Couldn’t prepare the receipt. Try downloading it again.</p>}
    </div>
  );
}
