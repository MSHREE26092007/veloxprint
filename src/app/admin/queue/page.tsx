"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BellRing, Download, Printer, Trash2, Loader2, Settings2, Store, CircleDot,
  Ban, Eye, ChevronDown, CheckCheck, KeyRound, Wallet, FileText, RefreshCw, Lock,
} from "lucide-react";
import {
  fetchHubs, fetchOrders, fetchRates, saveRates, setOrderStatus, markPaid, setHubStatus,
  fileDownloadUrl, purgeOrder, getAdminSecret, setAdminSecret, type Hub,
} from "@/lib/api";
import { DEFAULT_RATES, inr, inrShort, BINDING_LABELS, PAPER_LABELS, type Rates } from "@/lib/pricing";
import { HandoverModal } from "@/components/HandoverModal";
import type { Order } from "@/types/print";

const NEXT: Record<"queued" | "printing" | "ready", { label: string; next: Order["orderStatus"]; cls: string } | undefined> = {
  queued: { label: "Start Printing", next: "printing", cls: "bg-[#4F46E5] hover:bg-[#4338CA]" },
  printing: { label: "Mark Ready", next: "ready", cls: "bg-[#10B981] hover:bg-emerald-600" },
  ready: undefined,
};

function beep() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.12;
    o.connect(g); g.connect(ctx.destination); o.start();
    setTimeout(() => o.stop(), 190);
  } catch {}
}

function SpecTag({ children, tone }: { children: React.ReactNode; tone: "color" | "slate" | "indigo" | "amber" }) {
  const cls = tone === "color" ? "badge-color" : tone === "indigo" ? "bg-[#4F46E5] text-white"
    : tone === "amber" ? "bg-amber-400 text-slate-900" : "bg-slate-900 text-white";
  return <span className={`${cls} rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tracking-wide whitespace-nowrap`}>{children}</span>;
}

export default function AdminQueuePage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const [rates, setRates] = useState<Rates>(DEFAULT_RATES);
  const [loading, setLoading] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [draft, setDraft] = useState<Rates>(DEFAULT_RATES);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [handover, setHandover] = useState<Order | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const firstRef = useRef(true);
  const drawerRef = useRef(false);
  useEffect(() => { drawerRef.current = drawer; }, [drawer]);

  // Operator lock: in production the APIs need ADMIN_SECRET. We detect a 401
  // shape by probing status change once; simpler: prompt only after a failed
  // action. Here we check on mount whether a secret is stored — if the first
  // operator action fails we show the lock. Local mode never locks.
  const [locked, setLocked] = useState(false);
  const [secretInput, setSecretInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);

  async function act<T>(fn: () => Promise<T>): Promise<T | null> {
    try { return await fn(); }
    catch (e) {
      if (String((e as Error).message).includes("Operator authorization")) setLocked(true);
      return null;
    }
  }

  const unlock = async () => {
    if (!secretInput.trim()) return;
    setAdminSecret(secretInput.trim());
    setSecretInput("");
    setUnlockError(null);
    // Verify against a harmless operator call? rates PUT with same values is
    // easiest: probe by saving current rates back.
    const ok = await act(() => saveRates(rates));
    if (ok) { setLocked(false); await load(); }
    else setUnlockError("That secret didn't work. Check ADMIN_SECRET on the server.");
  };

  const load = useCallback(async () => {
    const [o, h, r] = await Promise.all([fetchOrders(), fetchHubs(), fetchRates()]);
    setOrders(o); setHubs(h); setRates(r);
    // Never clobber unsaved typing in the open rate drawer.
    setDraft(d => (drawerRef.current || savedMsg ? d : r));
    setLoading(false);

    if (!firstRef.current) {
      const fresh = o.filter(x => x.paymentStatus === "paid" && !seenRef.current.has(x.id));
      if (fresh.length) beep();
    }
    firstRef.current = false;
    o.forEach(x => seenRef.current.add(x.id));
  }, [savedMsg]);

  useEffect(() => {
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [load]);

  async function advance(order: Order, next: Order["orderStatus"]) {
    setBusyId(order.id);
    await act(() => setOrderStatus(order.id, next));
    await load();
    setBusyId(null);
  }

  async function markPaidAction(order: Order) {
    setBusyId(order.id);
    await act(() => markPaid(order.id, "CASH-COUNTER"));
    await load();
    setBusyId(null);
  }

  async function completeHandover(order: Order) {
    // OTP already verified server-side by HandoverModal — just refresh the queue.
    await load();
    setHandover(null);
    void order;
  }

  async function saveSettings() {
    setSaving(true);
    const saved = await act(() => saveRates(draft));
    if (saved) { setRates(saved); setSavedMsg(true); setTimeout(() => setSavedMsg(false), 2000); }
    setSaving(false);
  }

  async function cycleHubStatus(h: Hub) {
    const next: Hub["store_status"] = h.store_status === "open" ? "busy" : h.store_status === "busy" ? "closed" : "open";
    setHubs(hubs.map(x => x.id === h.id ? { ...x, store_status: next } : x));
    await act(() => setHubStatus(h.id, next));
  }

  const active = orders.filter(o => o.orderStatus !== "collected");
  const done = orders.filter(o => o.orderStatus === "collected");
  const revenue = done.reduce((s, o) => s + o.totalAmount, 0);

  if (loading) return <div className="grid place-items-center py-24 text-slate-400"><Loader2 className="size-8 animate-spin" /></div>;

  if (locked) return (
    <div className="mx-auto max-w-sm rounded-3xl bg-white border border-[#E2E8F0] shadow-sm p-6 text-center space-y-3 mt-8">
      <span className="inline-grid place-items-center size-12 rounded-2xl bg-indigo-50 text-[#4F46E5]"><Lock className="size-6" /></span>
      <h1 className="font-display font-extrabold text-lg">Operator terminal locked</h1>
      <p className="text-xs text-slate-500">Enter your shop secret (the <span className="font-mono font-bold">ADMIN_SECRET</span> from the server) to unlock printing, rates and handover. It stays on this device only.</p>
      <input type="password" value={secretInput} onChange={e => setSecretInput(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") unlock(); }}
        placeholder="••••••••••••" autoFocus
        className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm font-mono outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
      {unlockError && <p className="text-xs font-bold text-red-600">{unlockError}</p>}
      <button onClick={unlock} className="w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] text-white font-bold py-3 transition">Unlock terminal</button>
      {getAdminSecret() && (
        <button onClick={() => { setAdminSecret(null); setLocked(false); }} className="text-[11px] font-bold text-slate-400 underline underline-offset-2">Clear saved secret</button>
      )}
    </div>
  );

  return (
    <div className="space-y-4 min-w-0">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-extrabold tracking-tight inline-flex items-center gap-2 flex-wrap">
            <span className="relative grid place-items-center">
              <BellRing className="size-5 text-[#4F46E5]" />
              {active.length > 0 && <span className="absolute -right-1 -top-1 size-2 rounded-full bg-emerald-500 ring-2 ring-white" />}
            </span>
            Shop Queue
            <span className="rounded-full bg-[#4F46E5] text-white px-2 py-0.5 text-[11px] font-mono">{active.length} live</span>
          </h1>
          <p className="text-[11px] text-slate-500 mt-1 inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" /> Auto-refreshing every 2s · new paid jobs beep
          </p>
        </div>
        <button onClick={() => setDrawer(v => !v)} aria-expanded={drawer}
          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-bold hover:border-indigo-300 hover:text-[#4F46E5] transition">
          <Settings2 className="size-3.5" /> Rate card
          <ChevronDown className={`size-3.5 transition ${drawer ? "rotate-180" : ""}`} />
        </button>
      </div>

      {/* Stats strip */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: "Live jobs", value: String(active.length), cls: "text-[#4F46E5]" },
          { label: "Completed", value: String(done.length), cls: "text-[#10B981]" },
          { label: "Collected ₹", value: inrShort(revenue), cls: "text-slate-900" },
        ].map(s => (
          <div key={s.label} className="rounded-2xl bg-white border border-[#E2E8F0] px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{s.label}</p>
            <p className={`font-mono text-lg font-extrabold ${s.cls}`}>{s.value}</p>
          </div>
        ))}
      </div>

      {/* Rate card drawer */}
      <AnimatePresence initial={false}>
        {drawer && (
          <motion.section initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden">
            <div className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-extrabold text-sm inline-flex items-center gap-1.5"><Wallet className="size-4 text-[#4F46E5]" /> Live rate card</h2>
                <span className="text-[10px] font-bold text-slate-400">reflects in builder instantly</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {([
                  ["bwSingle", "B&W single"], ["bwDouble", "B&W duplex"], ["colorSingle", "Color single"],
                  ["colorDouble", "Color duplex"], ["glossyPerPage", "Glossy /pg"], ["a3Multiplier", "A3 ×"],
                  ["bindingSpiral", "Spiral bind"], ["bindingSoft", "Soft bind"], ["laminationPerSheet", "Lam. /sheet"],
                  ["deliveryFee", "Delivery fee"], ["gstPercent", "GST %"],
                ] as [keyof Rates, string][]).map(([k, label]) => (
                  <label key={k} className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {label}
                    <input type="number" step="0.5" min={0} value={draft[k]}
                      onChange={e => setDraft(d => ({ ...d, [k]: parseFloat(e.target.value) || 0 }))}
                      className="mt-1 w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 font-mono text-sm font-bold text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={saveSettings} disabled={saving}
                  className="rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white px-4 py-2.5 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition">
                  {saving ? <Loader2 className="size-4 animate-spin" /> : <CheckCheck className="size-4" />}
                  {savedMsg ? "Saved âœ“" : "Save rates"}
                </button>
                <button onClick={() => setDraft(rates)} className="rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-xs font-bold text-slate-500 inline-flex items-center gap-1.5">
                  <RefreshCw className="size-3.5" /> Reset
                </button>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 inline-flex items-center gap-1"><Store className="size-3" /> Hub status — tap to cycle</p>
                <div className="flex flex-wrap gap-1.5">
                  {hubs.map(h => (
                    <button key={h.id} onClick={() => cycleHubStatus(h)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold border transition ${
                        h.store_status === "open" ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                        : h.store_status === "busy" ? "bg-amber-50 border-amber-300 text-amber-800"
                        : "bg-red-50 border-red-300 text-red-700"}`}>
                      {h.store_status === "open" ? <CircleDot className="size-3" /> : h.store_status === "busy" ? <Printer className="size-3" /> : <Ban className="size-3" />}
                      <span className="truncate max-w-36">{h.name}</span> · {h.store_status.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Job cards */}
      <div className="space-y-3">
        <AnimatePresence initial={false}>
          {active.map(o => {
            const action = NEXT[o.orderStatus as "queued" | "printing" | "ready"];
            const ready = o.orderStatus === "ready";
            const totalPages = o.items.reduce((s, i) => s + i.billablePages * i.copies, 0);
            return (
              <motion.article key={o.id} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }}
                className={`rounded-2xl bg-white border shadow-sm overflow-hidden min-w-0 ${
                  ready ? "border-[#10B981] ring-2 ring-emerald-100" : o.paymentStatus !== "paid" ? "border-amber-300" : "border-[#E2E8F0]"}`}>
                <div className="px-4 pt-3 pb-2 flex items-start justify-between gap-2 border-b border-slate-100">
                  <div className="min-w-0">
                    <p className="font-mono font-extrabold text-base truncate">#{o.orderNumber}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {o.customerName} · <span className="font-mono">{o.customerPhone}</span> · {new Date(o.createdAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-base font-extrabold">{inr(o.totalAmount)}</p>
                    <p className="text-[10px] font-mono text-slate-400">{totalPages} pg · {o.items.length} file{o.items.length > 1 ? "s" : ""}</p>
                  </div>
                </div>

                <div className="px-4 py-3 space-y-2">
                  {o.items.map(it => (
                    <div key={it.id} className="rounded-xl border border-slate-100 bg-slate-50/80 p-2.5 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <SpecTag tone={it.colorMode === "color" ? "color" : "slate"}>{it.colorMode === "color" ? "COLOR" : "B&W"}</SpecTag>
                        <SpecTag tone="slate">{it.sides === "double" ? "DUPLEX" : "SINGLE"}</SpecTag>
                        <SpecTag tone={it.paperType === "A3" || it.paperType === "glossy" ? "amber" : "slate"}>{PAPER_LABELS[it.paperType].replace(" · ", " ").toUpperCase()}</SpecTag>
                        {it.binding !== "loose" && <SpecTag tone="indigo">{BINDING_LABELS[it.binding].toUpperCase()}</SpecTag>}
                        <SpecTag tone="indigo">{it.copies} {it.copies === 1 ? "COPY" : "COPIES"}</SpecTag>
                        {it.isFilePurged && <span className="rounded-md bg-red-100 text-red-700 px-1.5 py-0.5 text-[10px] font-extrabold">PURGED</span>}
                      </div>
                      <p className="text-xs font-bold truncate flex items-center gap-1"><FileText className="size-3.5 shrink-0 text-slate-400" /> {it.fileName}</p>
                      <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                        pages {it.pageRange === "all" ? `all ${it.detectedPages}` : it.pageRange} · {it.billablePages} billable · {it.orientation}
                      </p>
                      {!it.isFilePurged && (
                        <a href={fileDownloadUrl(it.id)} target="_blank" rel="noreferrer"
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-white border border-[#E2E8F0] px-2.5 py-1.5 text-[11px] font-bold hover:border-indigo-300 hover:text-[#4F46E5] transition">
                          <Download className="size-3" /> Download / Print
                        </a>
                      )}
                    </div>
                  ))}
                </div>

                <div className="px-4 pb-3 flex flex-wrap gap-2">
                  {o.paymentStatus !== "paid" ? (
                    <button disabled={busyId === o.id} onClick={() => markPaidAction(o)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2.5 text-xs font-bold disabled:opacity-50 transition">
                      {busyId === o.id ? <Loader2 className="size-3.5 animate-spin" /> : <Wallet className="size-3.5" />} Mark Paid (cash)
                    </button>
                  ) : action ? (
                    <button disabled={busyId === o.id} onClick={() => advance(o, action.next)}
                      className={`inline-flex items-center gap-1.5 rounded-xl ${action.cls} text-white px-3.5 py-2.5 text-xs font-bold disabled:opacity-50 transition`}>
                      {busyId === o.id ? <Loader2 className="size-3.5 animate-spin" /> : <Printer className="size-3.5" />} {action.label}
                    </button>
                  ) : (
                    <button onClick={() => setHandover(o)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] hover:bg-emerald-600 text-white px-3.5 py-2.5 text-xs font-bold pulse-ready transition">
                      <KeyRound className="size-3.5" /> Complete Handover
                    </button>
                  )}
                  <a href={`/order/${encodeURIComponent(o.orderNumber)}`} target="_blank" rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3.5 py-2.5 text-xs font-bold hover:border-indigo-300 transition">
                    <Eye className="size-3.5" /> Customer view
                  </a>
                </div>
              </motion.article>
            );
          })}
        </AnimatePresence>

        {!active.length && (
          <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-white p-10 text-center text-slate-400">
            <Printer className="size-10 mx-auto mb-2 text-slate-300" />
            <p className="font-display font-bold text-slate-600">Queue is clear</p>
            <p className="text-xs mt-1">Place a test order — it lands here instantly.</p>
          </div>
        )}
      </div>

      {/* Completed */}
      {done.length > 0 && (
        <details className="rounded-2xl bg-white border border-[#E2E8F0] p-4">
          <summary className="font-bold text-sm cursor-pointer inline-flex items-center gap-2">
            <Trash2 className="size-4 text-slate-400" /> Completed & purged ({done.length})
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs text-slate-500">
            {done.map(o => (
              <li key={o.id} className="flex justify-between gap-2 border-b border-slate-100 last:border-0 pb-1.5 last:pb-0">
                <span className="truncate"><span className="font-mono font-bold text-slate-700">#{o.orderNumber}</span> · PIN {o.pickupPin} · {o.customerName}</span>
                <span className="font-mono font-bold shrink-0">{inr(o.totalAmount)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <AnimatePresence>
        {handover && <HandoverModal order={handover} onClose={() => setHandover(null)} onComplete={completeHandover} />}
      </AnimatePresence>
    </div>
  );
}
