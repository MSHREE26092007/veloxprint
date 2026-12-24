"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  BellRing, Download, Printer, Trash2, Loader2, Settings2, Store, CircleDot,
  Ban, Eye, ChevronDown, CheckCheck, KeyRound, Wallet, FileText, RefreshCw, Lock, AlertCircle, Plus, Pencil, X, Search, CheckCircle2,
} from "lucide-react";
import {
  fetchHubs, fetchOrders, searchOperatorOrders, fetchRates, saveRates, setOrderStatus, markPaid, setHubStatus,
  downloadFile, purgeOrder, getAdminSecret, setAdminSecret, saveHub, ApiError, type Hub,
} from "@/lib/api";
import { DEFAULT_RATES, inr, inrShort, BINDING_LABELS, PAPER_LABELS, type Rates } from "@/lib/pricing";
import { TestMode } from "@/components/admin/TestMode";
import { PrivateTestLink } from "@/components/admin/PrivateTestLink";
import { acceptsOrders, isSampleHub } from "@/lib/hubs";
import { LaunchChecks } from "@/components/admin/LaunchChecks";
import { HandoverModal } from "@/components/HandoverModal";
import { PaymentConfirmationModal } from "@/components/admin/PaymentConfirmationModal";
import { OrderDetailsModal, orderStage } from "@/components/admin/OrderDetailsModal";
import type { Order } from "@/types/print";

const NEXT: Record<"queued" | "printing" | "ready", { label: string; next: Order["orderStatus"]; cls: string } | undefined> = {
  queued: { label: "Approve to print", next: "printing", cls: "bg-[#4F46E5] hover:bg-[#4338CA]" },
  printing: { label: "Mark Ready", next: "ready", cls: "bg-[#10B981] hover:bg-emerald-600" },
  ready: undefined,
};
type OrderFilter = "all" | "proof" | "payment" | "approval" | "printing" | "ready" | "history";

function beep() {
  try {
    const ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.12;
    o.connect(g); g.connect(ctx.destination); o.start();
    setTimeout(() => { o.stop(); void ctx.close(); }, 190);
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
  const [refreshing, setRefreshing] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [draft, setDraft] = useState<Rates>(DEFAULT_RATES);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [handover, setHandover] = useState<Order | null>(null);
  const [paymentConfirmation, setPaymentConfirmation] = useState<Order | null>(null);
  const [detailsOrder, setDetailsOrder] = useState<Order | null>(null);
  const [filter, setFilter] = useState<OrderFilter>("all");
  const [error, setError] = useState<string | null>(null);
  const [downloadId, setDownloadId] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [publicationError, setPublicationError] = useState<string | null>(null);
  const [savedShop, setSavedShop] = useState<Hub | null>(null);
  const [hubEditor, setHubEditor] = useState<Hub | "new" | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const searchRef = useRef("");
  const searchSequence = useRef(0);
  const loadSequence = useRef(0);
  const pendingLoad = useRef<number | null>(null);
  const authSequence = useRef(0);
  const seenRef = useRef<Set<string>>(new Set());
  const firstRef = useRef(true);
  const drawerRef = useRef(false);
  useEffect(() => { drawerRef.current = drawer; }, [drawer]);

  const [locked, setLocked] = useState(true);
  const [secretInput, setSecretInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const resetTerminal = useCallback((message?: string) => {
    ++authSequence.current; ++loadSequence.current; ++searchSequence.current;
    pendingLoad.current = null; searchRef.current = "";
    setOpening(null); setPublicationError(null);
    setAdminSecret(null); setOrders([]); setHubs([]); setSavedShop(null); setLocked(true);
    setSecretInput(""); setUnlockError(message ?? null); setError(null);
    setSearchInput(""); setActiveSearch(""); setSearching(false); setRefreshing(false); setFilter("all");
    setDrawer(false); drawerRef.current = false; setHubEditor(null); setHandover(null); setPaymentConfirmation(null); setDetailsOrder(null); setBusyId(null); setDownloadId(null);
    firstRef.current = true; seenRef.current = new Set();
  }, []);

  const load = useCallback((): Promise<boolean> => {
    const sequence = ++loadSequence.current;
    pendingLoad.current = sequence;
    const secret = getAdminSecret();
    const current = () => sequence === loadSequence.current && secret === getAdminSecret();
    return Promise.all([searchRef.current ? searchOperatorOrders(searchRef.current) : fetchOrders(), fetchHubs(true), fetchRates()]).then(([currentOrders, currentHubs, currentRates]) => {
      if (!current()) return false;
      setOrders(currentOrders); setHubs(currentHubs); setRates(currentRates);
      setSavedShop(previous => previous && currentHubs.some(h => h.id === previous.id &&
        h.is_active === previous.is_active && h.store_status === previous.store_status && h.name === previous.name) ? previous : null);
      setDetailsOrder(previous => previous ? currentOrders.find(order => order.id === previous.id) ?? null : null);
      setPaymentConfirmation(previous => previous ? currentOrders.find(order => order.id === previous.id && order.paymentStatus !== "paid") ?? null : null);
      setHandover(previous => previous ? currentOrders.find(order => order.id === previous.id && order.orderStatus === "ready") ?? null : null);
      setDraft(previous => drawerRef.current ? previous : currentRates);
      setLocked(false); setError(null);
      const paidIds = new Set(currentOrders.filter(order => order.paymentStatus === "paid").map(order => order.id));
      if (!firstRef.current && [...paidIds].some(id => !seenRef.current.has(id))) beep();
      firstRef.current = false; seenRef.current = paidIds;
      return true;
    }).catch(cause => {
      if (!current()) return false;
      const message = cause instanceof Error ? cause.message : "Could not load the shop queue.";
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
        resetTerminal(message);
      } else { setError(message); }
      return false;
    }).finally(() => {
      if (pendingLoad.current === sequence) pendingLoad.current = null;
    });
  }, [resetTerminal]);

  useEffect(() => {
    if (getAdminSecret()) void load();
    const timer = setInterval(() => {
      // Slow queries must finish before polling again. Explicit searches and
      // operator actions may still supersede the current request.
      if (pendingLoad.current === null && getAdminSecret() && document.visibilityState === "visible") void load();
    }, 5000);
    return () => clearInterval(timer);
  }, [load]);

  async function act<T>(action: () => Promise<T>): Promise<T | null> {
    const generation = authSequence.current;
    const secret = getAdminSecret();
    const current = () => generation === authSequence.current && secret === getAdminSecret();
    setError(null);
    try { const result = await action(); return current() ? result : null; }
    catch (cause) {
      if (!current()) return null;
      const message = cause instanceof Error ? cause.message : "The action failed. Please try again.";
      setError(message);
      if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
        resetTerminal(message);
      }
      return null;
    }
  }

  async function unlock() {
    if (!secretInput.trim() || unlocking) return;
    setUnlocking(true); setUnlockError(null); setError(null); ++authSequence.current;
    setAdminSecret(secretInput.trim());
    const unlocked = await load();
    if (unlocked) setSecretInput("");
    else setUnlockError("Could not unlock the terminal. Check the shop key and server connection.");
    setUnlocking(false);
  }

  async function searchOrders(query: string) {
    const sequence = ++searchSequence.current;
    const value = query.trim();
    searchRef.current = value; setActiveSearch(value);
    setOrders([]); setSearching(true); setDetailsOrder(null); setFilter("all"); firstRef.current = true;
    try { await load(); } finally { if (sequence === searchSequence.current) setSearching(false); }
  }

  function lockTerminal() {
    resetTerminal();
  }

  async function refreshOrders() {
    setRefreshing(true);
    try { await load(); } finally { setRefreshing(false); }
  }

  async function advance(order: Order, next: Order["orderStatus"]) {
    if (order.paymentStatus !== "paid") { setError("Confirm receipt of payment before approving this order for printing."); return; }
    const generation = authSequence.current;
    setBusyId(order.id);
    try { if (await act(() => setOrderStatus(order.id, next))) await load(); }
    finally { if (generation === authSequence.current) setBusyId(null); }
  }
  async function markPaidAction(order: Order, reference: string): Promise<void> {
    const generation = authSequence.current;
    const secret = getAdminSecret();
    const current = () => generation === authSequence.current && secret === getAdminSecret();
    setBusyId(order.id); setError(null);
    try {
      const updated = await markPaid(order.id, reference, order.upiProof?.version);
      if (!current()) return;
      setOrders(previous => previous.map(existing => existing.id === updated.id ? updated : existing));
      setPaymentConfirmation(null);
      await load();
    } catch (cause) {
      if (current() && cause instanceof ApiError && [401, 403].includes(cause.status)) resetTerminal(cause.message);
      throw cause;
    } finally { if (current()) setBusyId(null); }
  }
  async function completeHandover() {
    setHandover(null); await load();
  }
  async function saveSettings() {
    setSaving(true);
    try {
      const saved = await act(() => saveRates(draft));
      if (saved) { setRates(saved); setDraft(saved); setSavedMsg(true); setTimeout(() => setSavedMsg(false), 2000); }
    } finally { setSaving(false); }
  }
  async function openShop(shop: Hub) {
    if (opening) return;
    const generation = authSequence.current;
    setPublicationError(null);
    setSavedShop(null);
    setOpening(shop.id);
    try {
      await setHubStatus(shop.id, "open", true);
      // Recheck without operator headers so a hidden row can't appear as a successful launch.
      const publicShops = await fetchHubs();
      const listed = publicShops.find(h => h.id === shop.id && acceptsOrders(h));
      if (!listed) throw new Error("The storefront still cannot see this shop. Check Launch checks before taking orders.");
      if (generation === authSequence.current) setSavedShop(listed);
    } catch (cause) {
      if (generation !== authSequence.current) return;
      if (cause instanceof ApiError && cause.status === 401) {
        resetTerminal("Unlock the terminal again to open the shop.");
        return;
      }
      setPublicationError(cause instanceof Error ? cause.message : "Could not verify publication. Check the customer site.");
    } finally {
      if (generation === authSequence.current) {
        await load();
        if (generation === authSequence.current) setOpening(null);
      }
    }
  }

  useEffect(() => {
    if (!locked && window.location.hash === "#open-shop") {
      document.getElementById("open-shop")?.scrollIntoView({ block: "start" });
    }
  }, [locked]);

  async function cycleHubStatus(hub: Hub) {
    const next: Hub["store_status"] = hub.store_status === "open" ? "busy" : hub.store_status === "busy" ? "closed" : "open";
    const saved = await act(() => setHubStatus(hub.id, next));
    if (saved) { setSavedShop(saved); await load(); }
  }
  async function openFile(itemId: string, fileName: string) {
    const generation = authSequence.current;
    setDownloadId(itemId);
    try { await act(() => downloadFile(itemId, fileName)); }
    finally { if (generation === authSequence.current) setDownloadId(null); }
  }
  async function retryPurge(orderId: string) {
    const generation = authSequence.current;
    setBusyId(orderId);
    try { if (await act(() => purgeOrder(orderId))) await load(); }
    finally { if (generation === authSequence.current) setBusyId(null); }
  }

  const active = orders.filter(o => o.orderStatus !== "collected");
  const done = orders.filter(o => o.orderStatus === "collected");
  const awaitingPayment = active.filter(order => order.paymentStatus !== "paid");
  const proofs = awaitingPayment.filter(order => order.upiProof);
  const awaitingApproval = active.filter(order => order.paymentStatus === "paid" && order.orderStatus === "queued");
  const printing = active.filter(order => order.orderStatus === "printing");
  const readyOrders = active.filter(order => order.orderStatus === "ready");
  const filteredActive = filter === "proof" ? proofs : filter === "payment" ? awaitingPayment : filter === "approval" ? awaitingApproval :
    filter === "printing" ? printing : filter === "ready" ? readyOrders : filter === "history" ? [] : active;
  const filters: { value: OrderFilter; label: string; count: number }[] = [
    { value: "all", label: "All orders", count: orders.length },
    { value: "payment", label: "Awaiting payment", count: awaitingPayment.length },
    { value: "proof", label: "UPI proofs", count: proofs.length },
    { value: "approval", label: "Awaiting approval", count: awaitingApproval.length },
    { value: "printing", label: "Printing", count: printing.length },
    { value: "ready", label: "Ready", count: readyOrders.length },
    { value: "history", label: "History", count: done.length },
  ];
  const revenue = done.reduce((s, o) => s + o.totalAmount, 0);

  if (locked) return (
    <div className="mx-auto max-w-sm rounded-3xl bg-white border border-[#E2E8F0] shadow-sm p-6 text-center space-y-3 mt-8 sm:mt-16">
      <span className="inline-grid place-items-center size-12 rounded-2xl bg-indigo-50 text-[#4F46E5]"><Lock className="size-6" /></span>
      <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-indigo-500">Private admin workspace</p>
      <h1 className="font-display font-extrabold text-xl">Operator terminal locked</h1>
      <p className="text-sm leading-relaxed text-slate-500">Enter your shop access key to view orders, confirm payments and approve printing.</p>
      <input aria-label="Shop access key" type="password" value={secretInput} onChange={e => setSecretInput(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") unlock(); }}
        placeholder="••••••••••••" autoFocus autoComplete="current-password" disabled={unlocking}
        className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm font-mono outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
      {error && <p role="alert" className="text-xs text-amber-700">{error}</p>}
      {unlockError && <p role="alert" className="text-xs font-bold text-red-600">{unlockError}</p>}
      <button disabled={unlocking || !secretInput.trim()} onClick={unlock} className="w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-3 transition">{unlocking ? "Unlocking…" : "Unlock terminal"}</button>
      <p className="text-[11px] leading-relaxed text-slate-400">The access key is kept only for this browser session. Lock this terminal when you finish.</p>
      <button type="button" disabled={unlocking} onClick={() => resetTerminal()} className="text-[11px] font-bold text-slate-400 underline underline-offset-2 disabled:opacity-40">Clear saved access key</button>
    </div>
  );

  return (
    <div className="space-y-4 min-w-0">
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 flex items-start gap-2"><AlertCircle className="size-4 shrink-0 mt-0.5" /><span className="flex-1">{error}</span><button type="button" onClick={() => void load()} className="font-bold underline">Retry</button></div>}
      {/* Header */}
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight inline-flex items-center gap-2 flex-wrap">
            <span className="relative grid place-items-center">
              <BellRing className="size-5 text-[#4F46E5]" />
              {active.length > 0 && <span className="absolute -right-1 -top-1 size-2 rounded-full bg-emerald-500 ring-2 ring-white" />}
            </span>
            Orders & print approvals
          </h1>
          <p className="text-[11px] text-slate-500 mt-1 inline-flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live queue · refreshes every 5s · new paid orders beep
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={refreshing} onClick={() => void refreshOrders()} aria-label="Refresh orders"
            className="grid size-9 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-50"><RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} /></button>
          <button type="button" onClick={() => setDrawer(v => !v)} aria-expanded={drawer}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-xs font-bold hover:border-indigo-300 hover:text-[#4F46E5] transition">
            <Settings2 className="size-3.5" /> Rates & shops
            <ChevronDown className={`size-3.5 transition ${drawer ? "rotate-180" : ""}`} />
          </button>
          <button type="button" onClick={lockTerminal} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-slate-800"><Lock className="size-3.5" /> Lock terminal</button>
        </div>
      </div>

      <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-2xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-xs font-semibold text-indigo-800">
        <span className="inline-flex items-center gap-1.5"><Wallet className="size-3.5" /> 1. Confirm payment</span>
        <span className="inline-flex items-center gap-1.5"><Printer className="size-3.5" /> 2. Approve to print</span>
        <span className="inline-flex items-center gap-1.5"><KeyRound className="size-3.5" /> 3. Verify PIN at handover</span>
      </div>

      <div id="open-shop" className="scroll-mt-20 space-y-3 empty:hidden">
        {savedShop && <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
          <CheckCircle2 className="size-4 shrink-0" />
          <span className="flex-1">{savedShop.name} saved. {acceptsOrders(savedShop)
            ? "Visible to customers and accepting orders." : savedShop.is_active ? "Visible but closed." : "Hidden from customers."}</span>
          <button type="button" aria-label="Dismiss shop confirmation" onClick={() => setSavedShop(null)}><X className="size-4" /></button>
        </div>}
        {publicationError && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{publicationError}</p>}
        {!hubs.some(h => acceptsOrders(h) && !isSampleHub(h)) && hubs.filter(h => !isSampleHub(h)).map(h => (
          <section key={h.id} aria-label={h.name} className="rounded-2xl border border-indigo-200 bg-white p-4 text-sm shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Store className="size-4 text-indigo-600" />
              <h2 className="break-words font-bold">{h.name}</h2>
              <span className="rounded-full bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">{h.is_active ? "Closed" : "Inactive"}</span>
            </div>
            <p className="mt-1 break-words text-slate-600">{h.address}</p>
            <p className="mt-3 text-xs text-slate-600">Opening this shop publishes its address and accepts real pickup and delivery orders.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={!!opening} onClick={() => void openShop(h)}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-60">
                {opening === h.id && <Loader2 className="size-4 animate-spin" />}
                {opening === h.id ? "Checking storefront…" : "Open for live orders"}
              </button>
              <button type="button" disabled={!!opening} onClick={() => setHubEditor(h)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-indigo-700">
                Edit details
              </button>
            </div>
          </section>
        ))}
      </div>

      <TestMode />
      <PrivateTestLink hubs={hubs} />

      <form onSubmit={event => { event.preventDefault(); void searchOrders(searchInput); }} className="rounded-2xl bg-white border border-slate-200 p-3 space-y-2">
        <label htmlFor="operator-order-search" className="block text-xs font-bold text-slate-600">Find an order by number or phone</label>
        <div className="flex gap-2">
          <input id="operator-order-search" value={searchInput} onChange={event => setSearchInput(event.target.value)} maxLength={40} placeholder="VP-12345678 or phone number" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-indigo-400" />
          <button disabled={searching} className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{searching ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />} Search</button>
        </div>
        {activeSearch && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600"><span>{searching ? "Searching…" : `${orders.length} matching orders`} · {activeSearch}</span><button type="button" onClick={() => { setSearchInput(""); void searchOrders(""); }} className="font-bold text-indigo-600">Show recent queue</button></div>}
      </form>

      {/* Stats strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "Active orders", value: String(active.length), cls: "text-slate-900" },
          { label: "Awaiting payment", value: String(awaitingPayment.length), cls: "text-amber-600" },
          { label: "Awaiting approval", value: String(awaitingApproval.length), cls: "text-indigo-600" },
          { label: "Collected amount", value: inrShort(revenue), cls: "text-emerald-600" },
        ].map(s => (
          <div key={s.label} className="rounded-2xl bg-white border border-[#E2E8F0] px-3 py-2.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{s.label}</p>
            <p className={`font-mono text-lg font-extrabold ${s.cls}`}>{s.value}</p>
          </div>
        ))}
      </div>

      <LaunchChecks hubs={hubs} onAdd={() => setHubEditor("new")} onManage={() => {
        setDrawer(true);
        requestAnimationFrame(() => document.getElementById("rate-card")?.scrollIntoView({ block: "start" }));
      }} />

      {/* Rate card drawer */}
      <AnimatePresence initial={false}>
        {drawer && (
          <motion.section id="rate-card" style={{ scrollMarginTop: "5rem" }} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden">
            <div className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display font-extrabold text-sm inline-flex items-center gap-1.5"><Wallet className="size-4 text-[#4F46E5]" /> Live rate card</h2>
                <span className="text-[10px] font-bold text-slate-400">used for new orders</span>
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
                    <input type="number" step="0.01" min={k === "a3Multiplier" ? 0.01 : 0} max={k === "gstPercent" ? 100 : 9999.99} value={draft[k]}
                      onChange={e => setDraft(d => ({ ...d, [k]: parseFloat(e.target.value) || 0 }))}
                      className="mt-1 w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 font-mono text-sm font-bold text-slate-900 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={saveSettings} disabled={saving}
                  className="rounded-xl bg-[#4F46E5] hover:bg-[#4338CA] text-white px-4 py-2.5 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 transition">
                  {saving ? <Loader2 className="size-4 animate-spin" /> : <CheckCheck className="size-4" />}
                  {savedMsg ? "Saved ✓" : "Save rates"}
                </button>
                <button onClick={() => setDraft(rates)} className="rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-xs font-bold text-slate-500 inline-flex items-center gap-1.5">
                  <RefreshCw className="size-3.5" /> Reset
                </button>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5 inline-flex items-center gap-1"><Store className="size-3" /> Hub status — tap to cycle</p>
                <div className="flex flex-wrap gap-1.5">
                  {hubs.map(h => (
                    <button key={h.id} disabled={!h.is_active} onClick={() => cycleHubStatus(h)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold border transition ${
                        h.store_status === "open" ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                        : h.store_status === "busy" ? "bg-amber-50 border-amber-300 text-amber-800"
                        : "bg-red-50 border-red-300 text-red-700"}`}>
                      {h.store_status === "open" ? <CircleDot className="size-3" /> : h.store_status === "busy" ? <Printer className="size-3" /> : <Ban className="size-3" />}
                      <span className="truncate max-w-36">{h.name}</span> · {h.is_active ? h.store_status.toUpperCase() : "INACTIVE"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="border-t border-slate-100 pt-3 space-y-2">
                <h3 className="text-sm font-bold">Shop details & locations</h3>
                <p className="text-xs text-slate-500">Set the real shop address and coordinates shown to customers. Inactive hubs cannot accept new orders.</p>
                {hubs.map(hub => <div key={hub.id} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 p-2.5"><div className="min-w-0"><p className="text-xs font-bold truncate">{hub.name}</p><p className="text-[11px] text-slate-500 truncate">{hub.address}</p></div><button type="button" onClick={() => setHubEditor(hub)} className="inline-flex gap-1 text-xs font-bold text-indigo-600"><Pencil className="size-3.5" /> Edit</button></div>)}
                <button type="button" onClick={() => setHubEditor("new")} className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-300 px-3 py-2 text-xs font-bold text-indigo-600"><Plus className="size-3.5" /> Add print hub</button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      <div className="space-y-2">
        <nav aria-label="Order filters" className="flex flex-wrap gap-2">
          {filters.map(option => (
            <button key={option.value} type="button" aria-pressed={filter === option.value} onClick={() => setFilter(option.value)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${filter === option.value ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300"}`}>
              {option.label}<span className={`min-w-5 rounded-md px-1.5 py-0.5 text-center font-mono text-[10px] ${filter === option.value ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>{option.count}</span>
            </button>
          ))}
        </nav>
        <p className="text-[11px] text-slate-400">{activeSearch ? "Counts reflect your search results." : "Showing recent orders. Search by order number or phone to find older orders."}</p>
      </div>

      {/* Job cards */}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <AnimatePresence initial={false}>
          {filteredActive.map(o => {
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
                    <p className="text-[11px] text-slate-500 truncate">{o.customerName} · <span className="font-mono">{o.customerPhone}</span></p>
                    <p className="mt-0.5 text-[10px] text-slate-400">{new Date(o.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} IST</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-base font-extrabold">{inr(o.totalAmount)}</p>
                    <p className="text-[10px] font-mono text-slate-400">{totalPages} pg · {o.items.length} file{o.items.length > 1 ? "s" : ""}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 px-4 pt-3 text-[10px] font-extrabold">
                  <span className={`rounded-full px-2 py-1 ${ready ? "bg-emerald-50 text-emerald-700" : o.paymentStatus !== "paid" ? "bg-amber-50 text-amber-700" : "bg-indigo-50 text-indigo-700"}`}>{orderStage(o)}</span>
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${o.paymentStatus === "paid" ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{o.paymentStatus === "paid" && <CheckCircle2 className="size-3" />}{o.orderNumber.startsWith("VP-TEST-") ? "Private test · No charge" : o.paymentStatus === "paid" ? "Paid" : "Unpaid"}</span>
                </div>
                <div className="px-4 pt-2 text-xs text-slate-600"><strong>{o.fulfillmentType === "delivery" ? "Delivery" : "Pickup"}</strong> · {o.hubName ?? "Print hub"}{o.fulfillmentType === "delivery" && <p className="mt-1 whitespace-pre-wrap">{o.deliveryAddress}</p>}</div>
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
                        <button type="button" disabled={downloadId === it.id} onClick={() => openFile(it.id, it.fileName)}
                          className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-white border border-[#E2E8F0] px-2.5 py-1.5 text-[11px] font-bold hover:border-indigo-300 hover:text-[#4F46E5] transition">
                          {downloadId === it.id ? <Loader2 className="size-3 animate-spin" /> : <Download className="size-3" />} Download / Print
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="px-4 pb-3 flex flex-wrap gap-2">
                  {o.paymentStatus !== "paid" && (
                    <button type="button" disabled={busyId !== null} onClick={() => { setError(null); setPaymentConfirmation(o); }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2.5 text-xs font-bold disabled:opacity-50 transition">
                      <Wallet className="size-3.5" /> {o.upiProof ? "Review UPI proof" : "Confirm payment"}
                    </button>
                  )}
                  {action ? (
                    <button type="button" disabled={o.paymentStatus !== "paid" || busyId !== null} onClick={() => advance(o, action.next)}
                      className={`inline-flex items-center gap-1.5 rounded-xl ${action.cls} text-white px-3.5 py-2.5 text-xs font-bold disabled:bg-slate-200 disabled:text-slate-400 transition`}>
                      {busyId === o.id ? <Loader2 className="size-3.5 animate-spin" /> : <Printer className="size-3.5" />} {action.label}
                    </button>
                  ) : o.paymentStatus === "paid" && ready ? (
                    <button type="button" disabled={busyId !== null} onClick={() => setHandover(o)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#10B981] hover:bg-emerald-600 text-white px-3.5 py-2.5 text-xs font-bold pulse-ready disabled:opacity-50 transition">
                      <KeyRound className="size-3.5" /> Complete Handover
                    </button>
                  ) : null}
                  <button type="button" onClick={() => { setError(null); setDetailsOrder(o); }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3.5 py-2.5 text-xs font-bold hover:border-indigo-300 transition">
                    <Eye className="size-3.5" /> Order details
                  </button>
                </div>
                {o.orderStatus === "queued" && <p className="border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] leading-relaxed text-slate-500">{o.paymentStatus === "paid" ? "Approval moves this order to Printing. Use Download / Print to send each document to your printer." : "Confirm receipt of the full payment to enable print approval."}</p>}
              </motion.article>
            );
          })}
        </AnimatePresence>

        {searching && <div role="status" className="col-span-full rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 size-6 animate-spin text-indigo-500" />Searching orders…</div>}
        {!searching && (filter === "history" ? !done.length : !filteredActive.length && !(filter === "all" && done.length)) && (
          <div className="col-span-full rounded-2xl border-2 border-dashed border-slate-200 bg-white p-10 text-center text-slate-400">
            <Printer className="size-10 mx-auto mb-2 text-slate-300" />
            <p className="font-display font-bold text-slate-600">{activeSearch ? "No orders match this view" : filter === "approval" ? "No orders awaiting approval" : filter === "proof" ? "No UPI proofs awaiting review" : filter === "payment" ? "No payments awaiting confirmation" : filter === "printing" ? "No orders are printing" : filter === "ready" ? "No orders ready for handover" : filter === "history" ? "No completed orders loaded" : "No orders yet"}</p>
            <p className="text-xs mt-1">{activeSearch ? "Check the order number or phone, or choose another filter." : filter === "all" ? "New customer orders appear here automatically." : "Use search to find an older order, or choose another view."}</p>
            {filter !== "all" && <button type="button" onClick={() => setFilter("all")} className="mt-3 text-xs font-bold text-indigo-600">Show all orders</button>}
          </div>
        )}
      </div>

      {/* Completed */}
      {done.length > 0 && (filter === "all" || filter === "history") && (
        <details key={`${filter}:${activeSearch}`} open={filter === "history" || Boolean(activeSearch)} className="rounded-2xl bg-white border border-[#E2E8F0] p-4">
          <summary className="font-bold text-sm cursor-pointer inline-flex items-center gap-2">
            <Trash2 className="size-4 text-slate-400" /> Completed ({done.length})
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs text-slate-500">
            {done.map(o => (
              <li key={o.id} className="flex justify-between gap-3 border-b border-slate-100 last:border-0 py-2 last:pb-0">
                <button type="button" onClick={() => { setError(null); setDetailsOrder(o); }} aria-label={`View order ${o.orderNumber}`} className="min-w-0 text-left hover:text-indigo-600">
                  <span className="block truncate"><span className="font-mono font-bold text-slate-700">#{o.orderNumber}</span> · {o.customerName}</span>
                  <span className="mt-0.5 block text-[10px] text-slate-400">{o.items.every(item => item.isFilePurged) ? "Collected · documents deleted" : "Collected · document deletion pending"}</span>
                </button>
                <div className="text-right shrink-0"><span className="font-mono font-bold">{inr(o.totalAmount)}</span>{!o.items.every(item => item.isFilePurged) && <button type="button" disabled={busyId !== null} onClick={() => retryPurge(o.id)} className="block text-xs font-bold text-amber-700 mt-1 disabled:opacity-50">{busyId === o.id ? "Deleting…" : "Retry file deletion"}</button>}</div>
              </li>
            ))}
          </ul>
        </details>
      )}

      <AnimatePresence>
        {paymentConfirmation && <PaymentConfirmationModal key={paymentConfirmation.id + (paymentConfirmation.upiProof?.version ?? "")} order={paymentConfirmation} onClose={() => setPaymentConfirmation(null)} onConfirm={reference => markPaidAction(paymentConfirmation, reference)} />}
        {detailsOrder && <OrderDetailsModal order={detailsOrder} onClose={() => setDetailsOrder(null)} onDownload={openFile} downloadId={downloadId} error={error} />}
        {hubEditor && <HubEditor hub={hubEditor === "new" ? null : hubEditor} onClose={() => setHubEditor(null)} onSaved={async saved => { setPublicationError(null); setSavedShop(saved); setHubEditor(null); await load(); }} />}
        {handover && <HandoverModal order={handover} onClose={() => setHandover(null)} onComplete={completeHandover} />}
      </AnimatePresence>
    </div>
  );
}


function HubEditor({ hub, onClose, onSaved }: { hub: Hub | null; onClose: () => void; onSaved: (saved: Hub) => Promise<void> }) {
  const [name, setName] = useState(hub?.name ?? "");
  const [address, setAddress] = useState(hub?.address ?? "");
  const [latitude, setLatitude] = useState(hub?.latitude?.toString() ?? "");
  const [longitude, setLongitude] = useState(hub?.longitude?.toString() ?? "");
  const [wait, setWait] = useState(hub?.avg_wait_mins ?? 10);
  type Availability = Hub["store_status"] | "inactive";
  const [availability, setAvailability] = useState<Availability>(hub && !hub.is_active ? "inactive" : hub?.store_status ?? "open");
  const active = availability !== "inactive";
  const status = availability === "inactive" ? "closed" : availability;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setError(null);
    if (Boolean(latitude.trim()) !== Boolean(longitude.trim())) { setError("Enter both coordinates, or leave both blank."); return; }
    setSaving(true);
    try {
      const details = {
        name: name.trim(), address: address.trim(), avg_wait_mins: wait,
        latitude: latitude.trim() ? Number(latitude) : null, longitude: longitude.trim() ? Number(longitude) : null,
      };
      const onlyAvailability = hub && details.name === hub.name && details.address === hub.address &&
        details.avg_wait_mins === hub.avg_wait_mins && details.latitude === (hub.latitude ?? null) &&
        details.longitude === (hub.longitude ?? null);
      const saved = onlyAvailability
        ? await setHubStatus(hub.id, status, active)
        : await saveHub({ id: hub?.id, ...details, is_active: active, store_status: status });
      if (!saved || (hub && saved.id !== hub.id) || saved.is_active !== active || saved.store_status !== status)
        throw new Error("The saved availability differs from your selection. Refresh and check the shop.");
      await onSaved(saved);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save this hub."); }
    finally { setSaving(false); }
  }
  const fieldClass = "mt-1 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-normal text-slate-900 outline-none focus:border-indigo-400";
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label="Edit print hub" className="relative max-h-[90vh] overflow-y-auto w-full max-w-md rounded-3xl bg-white p-5 space-y-3 shadow-xl">
        <button type="button" disabled={saving} onClick={onClose} aria-label="Close hub editor" className="absolute right-4 top-4"><X className="size-5" /></button>
        <h2 className="font-display font-extrabold text-lg pr-8">{hub ? "Edit print hub" : "Add print hub"}</h2>
        <label className="block text-xs font-bold text-slate-600">Shop name<input value={name} onChange={event => setName(event.target.value)} required minLength={2} maxLength={120} className={fieldClass} /></label>
        <label className="block text-xs font-bold text-slate-600">Full address<textarea value={address} onChange={event => setAddress(event.target.value)} required minLength={5} maxLength={500} rows={2} className={fieldClass} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-bold text-slate-600">Latitude<input type="number" step="any" min={-90} max={90} value={latitude} onChange={event => setLatitude(event.target.value)} className={fieldClass} /></label>
          <label className="text-xs font-bold text-slate-600">Longitude<input type="number" step="any" min={-180} max={180} value={longitude} onChange={event => setLongitude(event.target.value)} className={fieldClass} /></label>
        </div>
        <p className="text-[11px] text-slate-500">Optional coordinates let customers find their nearest print hub.</p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-bold text-slate-600">Estimated wait (minutes)<input type="number" min={0} max={1440} required value={wait} onChange={event => setWait(Number(event.target.value))} className={fieldClass} /></label>
          <label className="text-xs font-bold text-slate-600">Shop availability
            <select value={availability} onChange={event => setAvailability(event.target.value as Availability)} className={fieldClass}>
              <option value="open">Open</option>
              <option value="busy">Busy</option>
              <option value="closed">Closed</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
        </div>
        <p className="text-xs font-medium text-slate-700">{!active ? "Hidden from customers. No new orders."
          : status === "closed" ? "Visible to customers. No new orders." : "Saving will make this shop visible and accept live orders."}</p>
        {error && <p role="alert" className="text-xs font-bold text-red-700">{error}</p>}
        <button disabled={saving} className="w-full rounded-xl bg-indigo-600 text-white px-4 py-3 font-bold disabled:opacity-50">{saving ? "Saving…" : "Save hub"}</button>
      </form>
    </div>
  );
}
