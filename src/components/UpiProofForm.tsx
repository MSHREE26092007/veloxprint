"use client";

import { useState } from "react";
import { ImageUp, Loader2, LockKeyhole } from "lucide-react";
import { submitUpiProof } from "@/lib/api";
import { upiTransactionId } from "@/lib/upi-proof";
import type { Order } from "@/types/print";

export function UpiProofForm({ order, onSubmitted, onCancel }: {
  order: Order; onSubmitted: (proof: NonNullable<Order["upiProof"]>) => void; onCancel: () => void;
}) {
  const [transaction, setTransaction] = useState(order.upiProof?.transactionId ?? "");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function selectFile(file: File | null) {
    setScreenshot(null);
    if (file && !["image/png", "image/jpeg"].includes(file.type)) return setError("Choose a PNG or JPEG screenshot.");
    if (file && (!file.size || file.size > 4 * 1024 * 1024)) return setError("Choose a screenshot of 4 MB or less.");
    setError("");
    setScreenshot(file);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !screenshot) return;
    const id = upiTransactionId(transaction);
    if (!id) return setError("Check the transaction ID. Use 6–64 letters, digits, hyphens or underscores.");
    setBusy(true);
    setError("");
    try {
      const upiProof = await submitUpiProof(order, id, screenshot);
      onSubmitted(upiProof);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed. Check your order pass before trying again.");
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="mt-4 space-y-3 rounded-2xl border border-indigo-100 bg-indigo-50/50 p-3 text-left">
      <div>
        <h3 className="text-sm font-extrabold text-indigo-950">{order.upiProof ? "Replace UPI proof" : "Send UPI payment proof"}</h3>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">Open the successful payment in your UPI app. Find the transaction ID or UTR in the details.</p>
      </div>
      <label className="block text-xs font-bold text-slate-700">UPI transaction ID
        <input required value={transaction} autoComplete="off" spellCheck={false} disabled={busy} maxLength={64}
          onChange={event => { setTransaction(event.target.value); setError(""); }}
          placeholder="Transaction ID or UTR"
          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono text-base font-normal focus:outline-indigo-500" />
      </label>
      <label className="block text-xs font-bold text-slate-700">Payment screenshot
        <input required type="file" accept="image/png,image/jpeg" disabled={busy}
          onChange={event => selectFile(event.target.files?.[0] ?? null)}
          className="mt-1.5 block w-full min-w-0 truncate rounded-xl border border-dashed border-indigo-300 bg-white p-2 font-normal file:mr-2 file:cursor-pointer file:rounded-lg file:bg-indigo-50 file:px-2 file:py-2 file:font-bold file:text-indigo-700" />
      </label>
      <p className="text-xs leading-relaxed text-slate-600">PNG or JPEG, up to 4 MB. Show the payee, amount and ID. Crop out your balance. Never share a PIN or OTP.</p>
      <p className="flex gap-1.5 text-xs text-indigo-900"><LockKeyhole className="size-4 shrink-0" />Only shop staff can view your upload. They’ll check it against the received payment.</p>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-xs font-semibold text-rose-800">{error}</p>}
      <button type="submit" disabled={!transaction.trim() || !screenshot || busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-3 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ImageUp className="size-4" />}
        {busy ? "Uploading…" : order.upiProof ? "Send replacement" : "Submit payment proof"}
      </button>
      <button type="button" disabled={busy} onClick={onCancel} className="w-full py-1 text-center text-xs font-bold text-indigo-700">Cancel</button>
    </form>
  );
}
