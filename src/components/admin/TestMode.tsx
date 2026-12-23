"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlaskConical } from "lucide-react";
import { adminHeaders } from "@/lib/api";
import { inr } from "@/lib/pricing";
import { stageLabel, type SignedTicket, type Stage } from "@/lib/simulation";
import { listenForTests, type Submission } from "@/lib/simulation-channel";
import { AdminDialog } from "./AdminDialog";

type Session = { pass: string; expires: number; customerOrigin: string | null };
type Action = "inspect" | "confirm" | "print" | "ready" | "collect";
type Entry = Submission & { reply: (update: { id: string; stage: Stage }) => void };
const button = "rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500";

async function review(pass: string, order: SignedTicket, action: Action, verified = false, pin = ""): Promise<SignedTicket> {
  const res = await fetch("/api/simulation/review", {
    method: "POST", headers: { ...adminHeaders(), "x-velox-test": pass, "Content-Type": "application/json" },
    body: JSON.stringify({ order, action, verified, pin }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not update the test order.");
  return data;
}

async function matchesImage(blob: Blob, hash: string | undefined) {
  if (!(blob instanceof Blob) || blob.type !== "image/jpeg" || blob.size > 4 * 1024 * 1024) return false;
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), x => x.toString(16).padStart(2, "0")).join("") === hash;
}

function ReviewProof({ entry, close, advance, busy, error }: {
  entry: Entry; close: () => void; advance: (action: Action, verified: boolean) => void; busy: boolean; error: string;
}) {
  const { ticket } = entry.order;
  const [url, setUrl] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [checked, setChecked] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!entry.screenshot) return;
    const reader = new FileReader();
    reader.onload = () => setUrl(String(reader.result));
    reader.onerror = () => setFailed(true);
    reader.readAsDataURL(entry.screenshot);
    return () => reader.abort();
  }, [entry.screenshot]);
  return <AdminDialog label="Review test UPI proof" closeLabel="Close test review" busy={busy} onClose={close} wide>
    <p className="mb-2 text-xs font-bold text-indigo-700">TEST MODE · ₹0 CHARGED</p>
    <h2 className="text-xl font-extrabold">Review test UPI proof</h2>
    <div className="my-4 rounded-xl bg-slate-50 p-4">
      <p className="font-mono text-sm">{ticket.orderNumber}</p>
      <strong className="text-2xl">{inr(ticket.total)}</strong>
      <p className="mt-2 text-sm">Test transaction ID</p>
      <strong className="select-all break-all font-mono">{ticket.transactionId}</strong>
    </div>
    {url && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
      className="w-full rounded-xl border border-indigo-100 p-2 text-xs font-bold text-indigo-700">
      <Image unoptimized src={url} alt="Test UPI payment screenshot" width={800} height={600}
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)}
        className={expanded ? "mb-2 h-auto w-full" : "mb-2 h-56 w-full object-contain"} />
      {expanded ? "Collapse screenshot" : "Enlarge screenshot"}
    </button>}
    {failed && <p role="alert">Image unavailable. Please restart the test.</p>}
    <p className="mt-3 text-xs text-slate-600">Compare the amount and ID above with the sample. This confirms a simulation only.</p>
    <label className="my-4 flex items-center gap-2 font-semibold">
      <input type="checkbox" checked={checked} disabled={!loaded || busy || failed} onChange={e => setChecked(e.target.checked)} />
      Payment received in full (simulation)
    </label>
    {error && <p role="alert" className="mb-2 text-red-700">{error}</p>}
    <button className={button + " w-full"} disabled={!loaded || !checked || busy || failed}
      onClick={() => advance("confirm", checked)}>Confirm test payment</button>
  </AdminDialog>;
}

function TestRow({ entry, update, pass }: { entry: Entry; update: (entry: Entry) => void; pass: string }) {
  const { ticket } = entry.order;
  const delivery = ticket.fulfillment === "delivery";
  const [reviewing, setReviewing] = useState(false);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function advance(action: Action, verified = false) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const order = await review(pass, entry.order, action, verified, pin);
      setReviewing(false); setPin("");
      update({ order, reply: entry.reply });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update test order."); }
    finally { setBusy(false); }
  }
  return <article className="space-y-3 rounded-xl border border-indigo-100 bg-white p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <strong className="font-mono">{ticket.orderNumber} · {inr(ticket.total)}</strong>
      <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">{stageLabel(ticket.stage, delivery)}</span>
    </div>
    <p className="text-xs text-slate-600">{delivery ? "Delivery" : "Pickup"} · {ticket.summary}</p>
    {ticket.stage === "review" && <button className={button} onClick={() => setReviewing(true)}>Review test UPI proof</button>}
    {reviewing && <ReviewProof entry={entry} close={() => { setReviewing(false); setError(""); }}
      busy={busy} error={error} advance={advance} />}
    {ticket.stage === "paid" && <button disabled={busy} className={button} onClick={() => advance("print")}>Approve test printing</button>}
    {ticket.stage === "printing" && <button disabled={busy} className={button} onClick={() => advance("ready")}>
      {delivery ? "Send test delivery" : "Mark test ready"}</button>}
    {ticket.stage === "ready" && <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void advance("collect"); }}>
      <input required aria-label={delivery ? "Test delivery PIN" : "Test pickup PIN"} inputMode="numeric" pattern="[0-9]{4}"
        maxLength={4} value={pin} onChange={e => setPin(e.target.value)} autoComplete="off"
        placeholder="4-digit test PIN" className="w-40 rounded-lg border border-slate-300 p-2" />
      <button disabled={busy} className={button}>{delivery ? "Confirm test delivery" : "Confirm test pickup"}</button>
    </form>}
    {error && !reviewing && <p role="alert" className="text-red-700">{error}</p>}
  </article>;
}

function TestQueue({ session }: { session: Session }) {
  const queue = useRef(new Map<string, Entry>());
  const [entries, setEntries] = useState<Entry[]>([]);
  const [proofs, setProofs] = useState(false);
  const [error, setError] = useState("");

  const update = useCallback((entry: Entry) => {
    if (Date.now() >= session.expires) return;
    const { stage, orderNumber: id } = entry.order.ticket;
    queue.current.set(id, entry);
    setEntries([...queue.current.values()].reverse());
    if (stage === "paid") setProofs(false);
    entry.reply({ id, stage });
  }, [session.expires]);

  useEffect(() => {
    let active = true;
    const pending = new Set<string>();
    const stop = listenForTests(session.pass, session.customerOrigin, async (message, reply) => {
      const { order, screenshot } = message ?? {};
      const id = order?.ticket?.orderNumber;
      if (!id || Date.now() >= session.expires || pending.has(id)) return;
      const current = queue.current.get(id);
      const stage = current?.order.ticket.stage;
      if (current && (stage !== "pending" || order.ticket.stage === "pending")) {
        reply({ id, stage: current.order.ticket.stage });
        return;
      }
      if (order.ticket.stage !== "pending" && order.ticket.stage !== "review") return;
      pending.add(id);
      try {
        const checked = await review(session.pass, order, "inspect");
        const proof = checked.ticket.stage === "review";
        if (proof && (!screenshot || !await matchesImage(screenshot, checked.ticket.imageHash)))
          throw new Error("The test proof could not be verified. Reopen the customer test.");
        if (!active) return;
        setError("");
        update({ order: checked, screenshot: proof ? screenshot : undefined, reply });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Could not read test order.");
      } finally { pending.delete(id); }
    });
    return () => { active = false; stop(); };
  }, [session, update]);

  const awaiting = entries.filter(e => e.order.ticket.stage === "review");
  const url = new URL("/test-order", session.customerOrigin || location.origin);
  url.hash = session.pass;
  return <div className="space-y-3">
    <a className="inline-block rounded-xl bg-indigo-600 px-4 py-3 font-bold text-white hover:bg-indigo-700"
      href={url.href} target="_blank" rel={url.origin === location.origin ? "noopener noreferrer" : "opener"}>
      Open test customer dashboard ↗
    </a>
    <p className="text-xs text-slate-600">Keep both tabs open in this browser until {new Date(session.expires).toLocaleTimeString()}. Refreshing admin or renewing the link clears the test queue.</p>
    <div className="flex gap-2 border-t border-indigo-200 pt-3">
      <button aria-pressed={!proofs} onClick={() => setProofs(false)} className="rounded-lg px-3 py-2 font-semibold aria-pressed:bg-indigo-100">Test orders ({entries.length})</button>
      <button aria-pressed={proofs} onClick={() => setProofs(true)} className="rounded-lg px-3 py-2 font-semibold aria-pressed:bg-indigo-100">Test UPI proofs ({awaiting.length})</button>
    </div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {!(proofs ? awaiting : entries).length && <p>{proofs ? "No test proofs to review." : "Waiting for a test order…"}</p>}
    {(proofs ? awaiting : entries).map(entry => <TestRow key={entry.order.ticket.orderNumber} entry={entry} update={update} pass={session.pass} />)}
  </div>;
}

export function TestMode() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => setSession(null), Math.max(0, session.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session]);
  async function start() {
    setBusy(true); setError("");
    try {
      const res = await fetch("/api/simulation/pass", { method: "POST", headers: adminHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setSession(data);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not start test mode."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Test mode" className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-sm text-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-bold"><FlaskConical className="size-4 text-indigo-700" />Test mode</h2>
        <p>Practice UPI review, printing and handover. No shop changes, charges or sales.</p></div>
      <div className="flex flex-wrap gap-2">
        {session && <button disabled={busy} onClick={() => setSession(null)} className="px-2 font-semibold">End test</button>}
        <button className={session ? "rounded-xl border border-indigo-200 bg-white px-3 py-2 font-semibold" : button}
          disabled={busy} onClick={start}>{session ? "Renew one-hour link" : "Start Test mode"}</button>
      </div>
    </div>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    {session && <TestQueue key={session.pass} session={session} />}
  </section>;
}
