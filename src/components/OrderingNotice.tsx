"use client";

import Link from "next/link";
import { useState } from "react";
import { RefreshCw, Store } from "lucide-react";
import { acceptsOrders } from "@/lib/hub-availability";
import { refreshShops, useShopStatus } from "@/lib/useShopStatus";
import { shopWhatsappUrl } from "@/lib/customer";

export function OrderingNotice({ payment = false }: { payment?: boolean }) {
  const { state, hubs } = useShopStatus();
  const [checking, setChecking] = useState(false);
  if (state === "ready" && hubs.some(acceptsOrders)) return null;
  if (state === "loading") return <p role="status" className="text-sm text-slate-600">Checking shop availability…</p>;
  const contact = shopWhatsappUrl("Hi VeloxPrint, when can I place a print order?");
  return (
    <section role="status" className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
      <Store aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div>
        <h2 className="text-sm font-extrabold">{state === "error" ? "We couldn’t check shop availability" : "New orders are paused"}</h2>
        <p className="mt-1 text-sm leading-relaxed">
          {payment ? "Please wait before sending money. For an existing order, open your pass for payment details."
            : "You can still estimate your bill. Files stay on this device until you place an order. Please wait to pay."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-bold">
          <button type="button" disabled={checking}
            onClick={async () => { setChecking(true); await refreshShops(); setChecking(false); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-2 hover:bg-amber-100">
            <RefreshCw className={`size-3.5 ${checking ? "animate-spin" : ""}`} /> {checking ? "Checking…" : "Check availability"}
          </button>
          <Link className="underline underline-offset-4" href="/track">Open an existing pass</Link>
          {contact && <a className="underline underline-offset-4" href={contact} target="_blank" rel="noreferrer">Contact the shop</a>}
        </div>
      </div>
    </section>
  );
}
