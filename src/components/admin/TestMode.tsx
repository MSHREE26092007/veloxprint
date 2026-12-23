"use client";

import { useEffect, useState } from "react";
import { adminHeaders } from "@/lib/api";
import { inr } from "@/lib/pricing";

type Session = { pass: string; expires: number };
type Ticket = { orderNumber: string; pickupPin: string; total: number; summary: string };
const stages = ["Paid (simulated)", "Printing", "Ready", "Collected"];
const actions = ["Simulate printing", "Mark test ready", "Confirm test pickup"];
const button = "rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50";

function TestQueue({ session }: { session: Session }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [steps, setSteps] = useState<Record<string, number>>({});
  useEffect(() => {
    const channel = new BroadcastChannel(session.pass);
    channel.onmessage = ({ data }) => {
      if (!data?.ticket || Date.now() >= session.expires) return;
      const ticket = data.ticket as Ticket;
      setTickets(old => old.some(t => t.orderNumber === ticket.orderNumber) ? old : [ticket, ...old]);
      channel.postMessage({ id: ticket.orderNumber, status: stages[steps[ticket.orderNumber] ?? 0] });
    };
    return () => channel.close();
  }, [session, steps]);

  return <div className="space-y-3">
    <a className="font-bold text-indigo-700 underline" href={"/test-order#" + session.pass} target="_blank" rel="noopener noreferrer">Open test customer dashboard</a>
    <p>Keep this tab open. Use the same browser until {new Date(session.expires).toLocaleTimeString()}. Renewing clears this test queue.</p>
    {!tickets.length && <p>Waiting for a simulated payment…</p>}
    {tickets.map(ticket => {
      const id = ticket.orderNumber;
      const step = steps[id] ?? 0;
      return <form key={id} className="space-y-2 rounded-xl bg-white p-4" onSubmit={e => {
        e.preventDefault();
        if (step >= 3 || Date.now() >= session.expires) return;
        setSteps(old => ({ ...old, [id]: step + 1 }));
        const channel = new BroadcastChannel(session.pass);
        channel.postMessage({ id, status: stages[step + 1] });
        channel.close();
      }}>
        <strong>{id} · {inr(ticket.total)} · {stages[step]}</strong>
        <p>{ticket.summary}</p>
        {step === 2 && <input required aria-label="Test pickup PIN" inputMode="numeric" pattern={ticket.pickupPin}
          placeholder="Test pickup PIN" className="mr-2 rounded-lg border p-2" />}
        {step < 3 && <button className={button}>{actions[step]}</button>}
      </form>;
    })}
  </div>;
}

export function TestMode() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(() => setSession(null), session.expires - Date.now());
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
      <div><h2 className="font-bold">Test mode</h2>
        <p>Practice checkout and pickup. No shop changes, saved PDFs, charges or sales.</p></div>
      <button className={button} disabled={busy} onClick={start}>{session ? "Renew one-hour link" : "Start Test mode"}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {session && <TestQueue key={session.pass} session={session} />}
  </section>;
}
