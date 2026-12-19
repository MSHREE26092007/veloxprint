"use client";

import { useEffect, useState } from "react";
import { Loader2, RefreshCw, Store } from "lucide-react";
import { refreshHubs, useStorefront } from "@/lib/storefront";
import { AvailabilityNotice } from "@/components/AvailabilityNotice";
import { ManualUpiPayment } from "@/components/ManualUpiPayment";
import { fetchPaymentConfig } from "@/lib/payments";
import type { PaymentConfig } from "@/types/payments";

export default function PaymentPageClient() {
  const { status, preferred } = useStorefront();
  if (!preferred) return <AvailabilityNotice loading={status === "loading"} failed={status === "error"} retry={refreshHubs} />;
  return <PaymentDetails />;
}

function PaymentDetails() {
  const [config, setConfig] = useState<PaymentConfig | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    fetchPaymentConfig().then(value => { if (active) setConfig(value); })
      .catch(() => { if (active) setError("Payment details could not load. Try again or confirm the details with the shop."); });
    return () => { active = false; };
  }, [attempt]);

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      {!config && !error && <p role="status" className="flex items-center justify-center gap-2 py-12 text-sm text-slate-600">
        <Loader2 className="size-5 animate-spin text-indigo-500" /> Loading payment details
      </p>}
      {error && <div className="rounded-2xl bg-amber-50 p-4 text-center">
        <p role="alert" className="text-sm text-amber-900">{error}</p>
        <button type="button" onClick={() => { setError(""); setAttempt(value => value + 1); }}
          className="mt-3 inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-indigo-700 ring-1 ring-indigo-100">
          <RefreshCw className="size-4" /> Retry payment details
        </button>
      </div>}
      {config?.upiId ? <ManualUpiPayment upiId={config.upiId} payeeName={config.upiPayeeName ?? "VeloxPrint"} qrImage={config.upiQrImage ?? null} />
        : config && <div className="py-5 text-center">
          <Store className="mx-auto size-8 text-indigo-500" />
          <h2 className="mt-3 text-lg font-bold">{config.provider === "razorpay" ? "Pay from your order" : "Confirm payment with the shop"}</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">{config.provider === "razorpay"
            ? "Open your order pass to pay its exact total through secure checkout. You can also arrange payment at the counter."
            : "Direct UPI payment details are not available yet. Ask the shop how to pay before making a transfer."}</p>
        </div>}
    </div>
  );
}
