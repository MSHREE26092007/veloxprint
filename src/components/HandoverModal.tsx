"use client";
import { useState } from "react";
import { motion } from "framer-motion";
import { X, Delete, ShieldCheck, Loader2, KeyRound } from "lucide-react";
import { verifyHandover } from "@/lib/api";
import type { Order } from "@/types/print";

interface Props {
  order: Order;
  onClose: () => void;
  onComplete: (order: Order) => Promise<void> | void;
}

/**
 * OTP handover: operator/agent asks the customer for their secret code and
 * types it here. The SERVER validates (3 wrong tries → 15-min lock) and, on
 * success, collects the order and purges its files. Never compare locally.
 */
export function HandoverModal({ order, onClose, onComplete }: Props) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [shredding, setShredding] = useState(false);

  async function submit() {
    if (busy || pin.length !== 4) return;
    setError(null);
    setBusy(true);
    try {
      const res = await verifyHandover(order.id, pin);
      if (!res.ok) {
        setError(res.message ?? "That code doesn't match this order.");
        if (typeof res.attemptsLeft === "number") setAttemptsLeft(res.attemptsLeft);
        setPin("");
        return;
      }
      setShredding(true);
      await onComplete(res.order ?? order);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Verification failed. Try again.");
      setPin(""); setShredding(false);
    } finally {
      setBusy(false);
    }
  }

  function tap(d: string) {
    setError(null);
    setPin(p => (p.length >= 4 ? p : p + d));
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <button aria-label="Close" className="absolute inset-0 bg-slate-950/60 backdrop-blur-sm cursor-default" onClick={() => { if (!busy) onClose(); }} />
      <motion.div role="dialog" aria-modal="true" aria-label="Complete handover"
        initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        className="relative w-full max-w-sm rounded-3xl bg-white border border-[#E2E8F0] shadow-2xl p-5 overflow-hidden">
        <button onClick={() => { if (!busy) onClose(); }} aria-label="Close" className="absolute top-3 right-3 grid place-items-center size-8 rounded-full hover:bg-slate-100 text-slate-500">
          <X className="size-4.5" />
        </button>

        {shredding ? (
          <div className="py-6 text-center">
            <div className="relative mx-auto w-24 h-28 overflow-hidden">
              <div className="absolute inset-0 grid place-items-center text-slate-300">
                <KeyRound className="size-10" />
              </div>
              {Array.from({ length: 9 }).map((_, i) => (
                <span key={i} className="absolute shred-strip rounded-sm bg-slate-300"
                  style={{
                    left: `${8 + i * 9.5}%`, top: "38%", width: "6%", height: "34%",
                    animationDelay: `${i * 55}ms`, opacity: 0.9,
                  }} />
              ))}
            </div>
            <p className="font-display font-extrabold text-lg mt-3">Completing handover…</p>
            <p className="text-xs text-slate-500 mt-1">Refreshing order and document status</p>
            <Loader2 className="size-5 animate-spin text-[#4F46E5] mx-auto mt-3" />
          </div>
        ) : (
          <>
            <div className="text-center">
              <span className="inline-grid place-items-center size-11 rounded-2xl bg-indigo-50 text-[#4F46E5]"><KeyRound className="size-5.5" /></span>
              <p className="font-display font-extrabold text-lg mt-2">Verify customer code</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Ask the customer for their 4-digit secret code for <span className="font-mono font-bold text-slate-700">#{order.orderNumber}</span>.
                {attemptsLeft !== null && attemptsLeft <= 1 && <span className="block font-bold text-red-600 mt-1">Only {attemptsLeft} attempt left before a 15-minute lock.</span>}
              </p>
            </div>

            <input autoFocus aria-label="Customer handover PIN" type="password" inputMode="numeric" maxLength={4} autoComplete="off" value={pin} disabled={busy}
              onChange={event => setPin(event.target.value.replace(/\D/g, ""))} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void submit(); } }}
              className="mt-4 w-full rounded-xl border-2 border-indigo-200 bg-slate-50 py-3 text-center font-mono text-2xl tracking-[0.5em] outline-none focus:border-indigo-500" />
            <div className="mt-3 flex justify-center gap-2" aria-hidden="true">
              {[0, 1, 2, 3].map(i => (
                <span key={i} className={`grid place-items-center w-12 h-14 rounded-xl border-2 font-mono text-2xl font-extrabold transition ${
                  pin[i] ? "border-[#4F46E5] bg-indigo-50 text-slate-900" : "border-[#E2E8F0] bg-slate-50 text-slate-300"}`}>
                  {pin[i] ?? "•"}
                </span>
              ))}
            </div>

            {error && <p className="mt-2 text-center text-xs font-bold text-red-600">{error}</p>}

            <div className="mt-4 grid grid-cols-3 gap-2">
              {["1","2","3","4","5","6","7","8","9"].map(d => (
                <button key={d} type="button" disabled={busy} onClick={() => tap(d)}
                  className="rounded-xl border border-[#E2E8F0] bg-white py-3 font-mono text-lg font-bold hover:bg-slate-50 active:scale-95 transition">{d}</button>
              ))}
              <button type="button" disabled={busy} onClick={() => setPin("")} className="rounded-xl border border-[#E2E8F0] bg-white py-3 text-xs font-bold text-slate-500 hover:bg-slate-50">Clear</button>
              <button type="button" disabled={busy} onClick={() => tap("0")} className="rounded-xl border border-[#E2E8F0] bg-white py-3 font-mono text-lg font-bold hover:bg-slate-50 active:scale-95 transition">0</button>
              <button type="button" disabled={busy} onClick={() => setPin(p => p.slice(0, -1))} aria-label="Backspace"
                className="rounded-xl border border-[#E2E8F0] bg-white py-3 grid place-items-center hover:bg-slate-50"><Delete className="size-4.5" /></button>
            </div>

            <button type="button" onClick={submit} disabled={pin.length !== 4 || busy}
              className="mt-3 w-full rounded-2xl bg-[#10B981] hover:bg-emerald-600 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-3 inline-flex items-center justify-center gap-2 transition">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4.5" />}
              Verify code & complete handover
            </button>
            <p className="mt-2 text-center text-[10px] text-slate-400">After handover, the shop queue shows the document deletion status.</p>
          </>
        )}
      </motion.div>
    </div>
  );
}

