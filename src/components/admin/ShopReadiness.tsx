"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Store } from "lucide-react";
import { acceptsOrders, isDemoHub } from "@/lib/hub-availability";
import type { PrintHub } from "@/types/print";

interface Health {
  productionReady: boolean;
  problems: string[];
  paymentsMode: "manual" | "test" | "live";
  payments: { upiId: string | null };
}

export function ShopReadiness({ hubs, edit }: { hubs: PrintHub[]; edit: (hub: PrintHub | "new") => void }) {
  const [check, setCheck] = useState(0);
  const [health, setHealth] = useState<Health | "failed" | null>(null);
  const shops = hubs.filter(hub => !isDemoHub(hub));
  const open = shops.filter(acceptsOrders);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/healthz", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        // A paused or incomplete installation returns a structured 503.
        const report: Health = await response.json();
        if (!Array.isArray(report.problems) || !report.payments) throw new Error();
        if (!controller.signal.aborted) setHealth(report);
      })
      .catch(() => { if (!controller.signal.aborted) setHealth("failed"); });
    return () => controller.abort();
  }, [check]);

  const ready = open.length > 0 && health && health !== "failed" && health.productionReady;
  return (
    <section aria-label="Shop readiness" className={`rounded-2xl border p-4 ${ready ? "border-emerald-200 bg-emerald-50 text-emerald-950" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-extrabold"><Store className="size-4" />
            {!open.length ? "New orders are paused" : `${open.length} ${open.length === 1 ? "shop" : "shops"} accepting orders`}
          </h2>
          {!open.length && <p className="mt-1 text-xs">{shops.length
            ? "To resume orders, select a shop and set it to active and open."
            : "Add your real shop name and pickup address. Example shops cannot take orders."}</p>}
          <div aria-live="polite" className="mt-1 space-y-1 text-xs">
            {!health ? <p>Checking setup…</p> : health === "failed" ? <p>Could not verify the store configuration. Try again.</p> : <>
              <p>{ready ? "Setup checks passed" : "Check store setup"} · {health.paymentsMode === "manual"
                ? health.payments.upiId ? "Manual UPI and cash" : "Counter payment only"
                : health.paymentsMode === "live" ? "Razorpay live mode" : "Razorpay test mode"}</p>
              {health.problems.map(problem => <p key={problem}>{problem}</p>)}
            </>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {!open.length && (shops.length ? shops.map(shop => (
            <button type="button" key={shop.id} onClick={() => edit(shop)} className="max-w-52 truncate rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">Edit {shop.name}</button>
          )) : <button type="button" onClick={() => edit("new")} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">Set up first shop</button>)}
          <button type="button" disabled={!health} onClick={() => { setHealth(null); setCheck(value => value + 1); }}
            className="inline-flex items-center gap-1 rounded-lg border border-current px-3 py-2 text-xs font-bold">
            <RefreshCw className="size-3.5" /> Check setup
          </button>
        </div>
      </div>
    </section>
  );
}
