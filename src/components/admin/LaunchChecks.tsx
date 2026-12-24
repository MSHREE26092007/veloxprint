"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, RefreshCw, Store } from "lucide-react";
import { acceptsOrders, isSampleHub } from "@/lib/hubs";
import type { Hub } from "@/lib/api";

interface Health {
  productionReady: boolean;
  supabaseProjectRef?: string | null;
  mode: "local" | "supabase";
  problems: string[];
  paymentsMode: "manual" | "test" | "live";
}

export function LaunchChecks({ hubs, onAdd, onManage }: {
  hubs: Hub[]; onAdd: () => void; onManage: () => void;
}) {
  const real = hubs.filter(h => acceptsOrders(h) && !isSampleHub(h));
  const [expanded, setExpanded] = useState(() => !real.length);
  const [attempt, setAttempt] = useState(0);
  // Refresh after a hub edit without querying the storage backend on every queue poll.
  const revision = JSON.stringify([attempt, hubs.map(h => [h.id, h.name, h.is_active, h.store_status])]);
  const [result, setResult] = useState<{ revision: string; health: Health | null }>();
  const checking = result?.revision !== revision;
  const health = checking ? null : result?.health;

  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const res = await fetch("/api/healthz", { cache: "no-store", signal: controller.signal });
        // A 503 can be a valid readiness report with steps for the operator.
        if (!res.ok && res.status !== 503) throw new Error();
        const report: Health = await res.json();
        if (!Array.isArray(report.problems) || typeof report.productionReady !== "boolean") throw new Error();
        if (!controller.signal.aborted) setResult({ revision, health: report });
      } catch {
        if (!controller.signal.aborted) setResult({ revision, health: null });
      }
    }
    void check();
    return () => controller.abort();
  }, [revision]);

  const passed = !!health?.productionReady && real.length > 0;
  return (
    <section aria-label="Launch checks" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="flex flex-wrap items-center gap-2 text-left text-sm font-bold" aria-expanded={expanded}
          aria-controls="launch-details" onClick={() => setExpanded(open => !open)}>
          {passed ? <CheckCircle2 className="size-4 text-emerald-600" /> : <AlertCircle className="size-4 text-amber-600" />}
          Launch checks
          <span className={`text-xs ${passed ? "text-emerald-700" : "text-amber-800"}`} role="status">
            {checking ? "Checking…" : !health ? "Check unavailable" : passed ? "Configuration passed" : "Setup needed"}
          </span>
          <ChevronDown className={`size-4 transition ${expanded ? "rotate-180" : ""}`} />
        </button>
        <button type="button" disabled={checking} onClick={() => setAttempt(value => value + 1)}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 disabled:opacity-50">
          <RefreshCw className={`size-3.5 ${checking ? "animate-spin" : ""}`} /> Recheck
        </button>
      </div>
      <div id="launch-details" hidden={!expanded} className="mt-3 space-y-3 border-t border-slate-100 pt-3 text-sm text-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 font-bold"><Store className="size-4" />
              {real.length ? `${real.length} active shop${real.length === 1 ? "" : "s"} accepting orders` : "No real shop is accepting orders"}
            </p>
            {!real.length && <p className="mt-1 text-xs">Add your shop or edit an existing location. Choose Open or Busy to accept live orders.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {!real.length && <button type="button" onClick={onAdd} className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white">Set up a shop</button>}
            <button type="button" onClick={onManage} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-indigo-700">Review rates and locations</button>
          </div>
        </div>
        {health && <p className="text-xs font-semibold">{health.mode === "supabase" ? "Supabase" : "Local storage"} · {health.paymentsMode === "manual" ? "Staff verify payments" : `Razorpay (${health.paymentsMode})`}</p>}
        {health?.supabaseProjectRef && (
          <a href={`https://supabase.com/dashboard/project/${health.supabaseProjectRef}/editor`}
            className="block break-all text-xs font-semibold text-indigo-700 underline" target="_blank" rel="noreferrer">
            Open the connected Supabase project ({health.supabaseProjectRef})
          </a>
        )}
        {!!health?.problems.length && <ul className="list-disc space-y-1 rounded-xl bg-amber-50 py-3 pr-3 pl-7 text-xs text-amber-900">
          {health.problems.map(problem => <li key={problem}>{problem}</li>)}
        </ul>}
        {!checking && !health && <p role="alert">The readiness report could not load. Recheck before taking orders.</p>}
        <p className="text-xs leading-relaxed text-slate-600">Before launch, confirm the rate card, tax and payment recipient. Run a test order through payment, printing, PIN handover and document deletion. Configuration checks cannot verify those steps.</p>
      </div>
    </section>
  );
}
