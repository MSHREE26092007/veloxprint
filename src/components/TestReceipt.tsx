"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, FileImage } from "lucide-react";
import { MAX_FILE_BYTES } from "@/lib/pdfParser";
import { inr } from "@/lib/pricing";
import { stageLabel, stages, type Stage, type TestReceipt, type SignedTicket } from "@/lib/simulation";
import { connectToAdmin, type Submission } from "@/lib/simulation-channel";
import { upiTransactionId } from "@/lib/upi-proof";

const button = "rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500";

async function sample(ticket: TestReceipt["ticket"], id: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 800; canvas.height = 470;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create a sample. Choose a test image.");
  ctx.fillStyle = "#eef2ff"; ctx.fillRect(0, 0, 800, 470);
  ctx.fillStyle = "#3730a3"; ctx.font = "bold 28px sans-serif";
  ctx.fillText("VELOXPRINT   /   TEST ONLY", 48, 70);
  ctx.fillStyle = "#0f172a"; ctx.font = "bold 66px sans-serif";
  ctx.fillText(inr(ticket.total), 48, 170);
  ctx.font = "30px monospace";
  ctx.fillText("Order   " + ticket.orderNumber, 48, 252);
  ctx.fillText("UPI ID  " + id, 48, 312);
  ctx.fillStyle = "#9f1239"; ctx.font = "bold 32px sans-serif";
  ctx.fillText("SAMPLE · NO MONEY TRANSFERRED", 48, 413);
  return new Promise<File>((resolve, reject) => canvas.toBlob(blob => blob
    ? resolve(new File([blob], "sample-test-proof.png", { type: "image/png" }))
    : reject(new Error("Could not create sample.")), "image/png"));
}

function ProofForm({ order, pass, onSubmit }: { order: SignedTicket; pass: string; onSubmit: (submission: Submission) => void }) {
  const [id, setId] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function useSample() {
    setBusy(true); setError("");
    try {
      const ref = "TEST-" + order.ticket.orderNumber.slice(4).toUpperCase();
      setImage(await sample(order.ticket, ref)); setId(ref);
    } catch { setError("Could not create sample. Choose a test image."); }
    finally { setBusy(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !image) return;
    if (!upiTransactionId(id)) return setError("Use 6–64 letters or numbers, with optional hyphens or underscores.");
    if (image.size > MAX_FILE_BYTES) return setError("Choose a screenshot up to 4 MB.");
    setBusy(true); setError("");
    try {
      const form = new FormData();
      form.set("order", JSON.stringify(order)); form.set("transactionId", id); form.set("screenshot", image);
      const res = await fetch("/api/simulation/proof", { method: "POST", headers: { "x-velox-test": pass }, body: form });
      if (!res.ok) throw new Error((await res.json()).error);
      const bytes = Uint8Array.from(atob(res.headers.get("X-Test-Order") ?? ""), x => x.charCodeAt(0));
      const review: SignedTicket = JSON.parse(new TextDecoder().decode(bytes));
      onSubmit({ order: review, screenshot: await res.blob() });
    } catch (e) { setError(e instanceof Error && !(e instanceof SyntaxError) ? e.message : "Upload failed. Try again."); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="space-y-4 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">Test UPI proof</h2>
      <button className="text-sm font-bold text-indigo-700 underline" type="button" disabled={busy} onClick={useSample}>Use sample proof</button>
    </div>
    <p className="text-sm text-slate-600">Use fictional details only. No transfer is needed. The screenshot stays in the test tabs after the server checks it.</p>
    <label className="block text-sm font-bold">Test UPI transaction ID
      <input value={id} required autoComplete="off" placeholder="TEST-123456" maxLength={64} disabled={busy}
        onChange={e => setId(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-3 font-mono font-medium" />
    </label>
    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-indigo-300 bg-white p-4 text-sm focus-within:ring-2 focus-within:ring-indigo-600">
      <FileImage className="size-6 shrink-0 text-indigo-600" />
      <span className="min-w-0"><strong className="block break-all">{image?.name || "Choose test screenshot"}</strong>PNG or JPEG · Up to 4 MB</span>
      <input className="sr-only" aria-label="Test payment screenshot" type="file" accept="image/png,image/jpeg" disabled={busy}
        onChange={e => { setImage(e.target.files?.[0] ?? null); e.target.value = ""; setError(""); }} />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <button className={button + " w-full"} disabled={busy || !image || !id.trim()}>{busy ? "Preparing…" : "Submit test payment proof"}</button>
  </form>;
}

export function TestOrderReceipt({ receipt, pass, adminOrigin, onReset }: {
  receipt: TestReceipt; pass: string; adminOrigin: string | null; onReset: () => void;
}) {
  const { ticket, pickupPin } = receipt;
  const [message, setMessage] = useState<Submission>({ order: { ticket, signature: receipt.signature } });
  const [stage, setStage] = useState<Stage>("pending");
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let lastReply = Date.now();
    let acknowledged = false;
    const connection = connectToAdmin(pass, adminOrigin, update => {
      if (update?.id !== ticket.orderNumber || !stages.includes(update.stage)) return;
      lastReply = Date.now(); setOffline(false);
      setStage(old => stages.indexOf(update.stage) > stages.indexOf(old) ? update.stage : old);
      if (update.stage !== "pending") acknowledged = true;
      if (message.screenshot && stages.indexOf(update.stage) >= stages.indexOf("paid"))
        setMessage({ order: message.order });
    });
    function sync() {
      connection.send(acknowledged ? { order: message.order } : message);
      if (Date.now() - lastReply > 10000) setOffline(true);
    }
    sync();
    const timer = setInterval(sync, 3000);
    return () => { clearInterval(timer); connection.close(); };
  }, [pass, adminOrigin, message, ticket.orderNumber]);

  const delivery = ticket.fulfillment === "delivery";
  return <section className="mx-auto max-w-xl space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
    <div className="flex items-center gap-3"><CheckCircle2 className="size-8 text-emerald-600" />
      <div><h1 className="text-xl font-extrabold">Test order placed</h1><strong className="font-mono text-indigo-700">{ticket.orderNumber}</strong></div>
    </div>
    <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{delivery ? "Delivery" : "Pickup"} · {ticket.summary}</span>
      <strong>{inr(ticket.total)} simulated · ₹0 charged</strong></div>
    <p role="status" className="rounded-xl bg-indigo-50 px-4 py-3 font-bold text-indigo-800">
      {stage === "pending" && message.screenshot ? "Sending proof to admin…" : stageLabel(stage, delivery)}
    </p>
    {offline && stage !== "collected" && <p role="alert" className="text-sm text-amber-800">Waiting for the original admin tab. Switch back to it. If closed or renewed, start a fresh test.</p>}
    {message.order.ticket.stage === "pending" && stage === "pending" &&
      <ProofForm order={message.order} pass={pass} onSubmit={setMessage} />}
    {message.order.ticket.transactionId && <p className="break-all text-sm">Test UPI reference · <strong>{message.order.ticket.transactionId}</strong></p>}
    {stage !== "collected" ? <div className="flex items-center justify-between rounded-xl bg-slate-100 p-4">
      <span className="font-semibold">{delivery ? "Test delivery PIN" : "Test pickup PIN"}</span>
      <strong className="font-mono text-2xl tracking-widest">{pickupPin}</strong>
    </div> : <button className={button} onClick={onReset}>Test another PDF</button>}
    <p className="text-xs text-slate-600">The PDF was discarded. Keep both tabs open for live updates.</p>
  </section>;
}
