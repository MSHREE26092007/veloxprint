"use client";

import { useEffect, useState } from "react";
import { ExternalLink, FlaskConical } from "lucide-react";
import { adminHeaders, type Hub } from "@/lib/api";
import { allowsPrivateTest } from "@/lib/hubs";

export function PrivateTestLink({ hubs }: { hubs: Hub[] }) {
  const eligible = hubs.filter(allowsPrivateTest);
  const [selected, setSelected] = useState("");
  const hub = eligible.find(h => h.id === selected) ?? eligible[0];
  const [link, setLink] = useState<{ id: string; url: string; expires: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!link) return;
    const timer = setTimeout(() => setLink(null), Math.max(0, link.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [link]);
  if (!hub) return null;

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/test-orders/pass", {
        method: "POST", headers: { ...adminHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ hubId: hub.id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const url = new URL("/test-order", process.env.NEXT_PUBLIC_CUSTOMER_SITE_URL || window.location.origin);
      url.hash = data.pass;
      setLink({ id: hub.id, url: url.href, expires: data.expires });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not start a test."); }
    finally { setBusy(false); }
  }

  return <section aria-label="Private testing" className="flex flex-wrap items-center gap-3 rounded-2xl border border-indigo-200 bg-white p-4">
    <span className="grid size-10 place-items-center rounded-xl bg-indigo-50 text-indigo-700"><FlaskConical className="size-5" /></span>
    <div className="flex-1 min-w-44">
      <h2 className="font-bold text-sm">Private test order · {hub.name}</h2>
      <p className="mt-1 text-xs text-slate-600">Shop closed · One ₹0 checkout per link · Keep the link private.</p>
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
    {eligible.length > 1 && <select aria-label="Closed shop for test" value={hub.id} disabled={busy}
      onChange={e => { setSelected(e.target.value); setLink(null); }} className="rounded-lg border border-slate-200 p-2 text-sm">
      {eligible.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
    </select>}
    {link?.id === hub.id && <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(() => setLink(null), 1000)}
      className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-xs font-bold text-white hover:bg-indigo-700">
      Open customer test page <ExternalLink className="size-4" />
    </a>}
    <button type="button" disabled={busy} onClick={generate}
      className="rounded-xl border border-indigo-200 px-3 py-3 font-bold text-indigo-700 text-xs hover:bg-indigo-50 disabled:opacity-50">
      {busy ? "Creating…" : link?.id === hub.id ? "New link" : "Create 15-minute test link"}
    </button>
  </section>;
}
