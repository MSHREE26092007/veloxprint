"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Copy, Layers, RefreshCw } from "lucide-react";
import { fetchRates } from "@/lib/api";
import { useStorefront } from "@/lib/storefront";
import {
  BINDING_LABELS, PAPER_LABELS, computeBill, inr, ratePerPage,
  type Binding, type ColorMode, type PaperType, type Rates, type Sides,
} from "@/lib/pricing";
import type { FulfillmentType } from "@/types/print";

const inputStyle = "mt-1.5 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-base font-medium text-slate-900 focus:outline-2 focus:outline-indigo-500 sm:text-sm";
const labelStyle = "block min-w-0 text-xs font-bold text-slate-600";

function Options<T extends string>({ label, value, choices, change }: {
  label: string; value: T; choices: [T, string][]; change: (value: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={labelStyle}>{label}</legend>
      <div className="mt-1.5 flex rounded-xl bg-slate-100 p-1">
        {choices.map(([id, title]) => (
          <button type="button" key={id} aria-pressed={id === value} onClick={() => change(id)}
            className="flex-1 rounded-lg px-1 py-2 text-xs font-bold text-slate-600 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm">
            {title}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function EstimateCopy({ summary }: { summary: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(summary);
      setState("copied");
    } catch { setState("manual"); }
  }
  return (
    <>
      <button type="button" onClick={copy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 font-bold text-indigo-700 hover:bg-indigo-50">
        <Copy aria-hidden="true" className="size-4" />
        {state === "copied" ? "Estimate copied" : "Copy estimate"}
      </button>
      {state === "manual" && <label className={labelStyle}>Select and copy this estimate
        <textarea readOnly onFocus={event => event.currentTarget.select()} value={summary} rows={5} className={inputStyle} />
      </label>}
    </>
  );
}

export function PrintEstimate() {
  const { preferred, status } = useStorefront();
  const [rates, setRates] = useState<Rates | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pages, setPages] = useState("10");
  const [copies, setCopies] = useState("1");
  const [colorMode, setColor] = useState<ColorMode>("bw");
  const [sides, setSides] = useState<Sides>("single");
  const [paperType, setPaper] = useState<PaperType>("A4-75");
  const [binding, setBinding] = useState<Binding>("loose");
  const [method, setMethod] = useState<FulfillmentType>("pickup");

  useEffect(() => {
    let request = 0;
    const load = async () => {
      const id = ++request;
      try {
        const current = await fetchRates();
        if (id === request) { setRates(current); setFailed(false); }
      } catch {
        if (id === request) { setRates(null); setFailed(true); }
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { request++; window.removeEventListener("focus", load); };
  }, [retry]);

  if (failed) return (
    <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      Current rates are unavailable.
      <button onClick={() => { setFailed(false); setRetry(n => n + 1); }} className="ml-2 inline-flex items-center gap-1 font-bold underline">
        <RefreshCw className="size-4" /> Try again
      </button>
    </div>
  );
  if (!rates) return <p role="status" className="text-sm text-slate-600">Loading current prices…</p>;

  const validPages = /^\d+$/.test(pages) && Number(pages) > 0 && Number(pages) <= 2000;
  const validCopies = /^\d+$/.test(copies) && Number(copies) > 0 && Number(copies) <= 100;
  const spec = { colorMode, sides, paperType, binding, copies: Number(copies), billablePages: Number(pages) };
  const bill = validPages && validCopies ? computeBill([spec], method, rates.gstPercent > 0, rates) : null;
  const duplex = bill && sides === "single" && spec.billablePages > 1
    ? computeBill([{ ...spec, sides: "double" }], method, rates.gstPercent > 0, rates) : null;
  const sheets = Math.ceil(spec.billablePages / (sides === "double" ? 2 : 1)) * spec.copies;
  const summary = bill ? [
    `VeloxPrint estimate · ${inr(bill.total)} · ${method === "pickup" ? "Pickup" : "Delivery"}`,
    `${spec.billablePages} pages × ${spec.copies} · ${colorMode === "bw" ? "B&W" : "Color"} · ${sides}-sided`,
    `${PAPER_LABELS[paperType]} · ${BINDING_LABELS[binding]}`,
    `Print and finishing ${inr(bill.subtotal)} · Delivery ${inr(bill.deliveryFee)} · GST ${inr(bill.gst)}`,
    "Final price confirmed at checkout.",
  ].join("\n") : "";

  return (
    <div className="grid items-start gap-4 sm:grid-cols-[1.12fr_1fr]">
      <section aria-label="Print settings" className="min-w-0 space-y-4 rounded-3xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3">
          <label className={labelStyle}>Pages per copy
            <input inputMode="numeric" value={pages} aria-invalid={!validPages} onChange={e => setPages(e.target.value)} className={inputStyle} />
          </label>
          <label className={labelStyle}>Copies
            <input inputMode="numeric" value={copies} aria-invalid={!validCopies} onChange={e => setCopies(e.target.value)} className={inputStyle} />
          </label>
        </div>
        {!bill && <p role="alert" className="text-xs text-rose-700">Enter whole numbers from 1 to 2,000 pages and 1 to 100 copies.</p>}
        <Options label="Ink" value={colorMode} change={setColor} choices={[["bw", "B&W"], ["color", "Color"]]} />
        <Options label="Print sides" value={sides} change={setSides} choices={[["single", "Single-sided"], ["double", "Double-sided"]]} />
        <label className={labelStyle}>Paper
          <select className={inputStyle} value={paperType} onChange={e => setPaper(e.target.value as PaperType)}>
            {Object.entries(PAPER_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className={labelStyle}>Finishing
          <select className={inputStyle} value={binding} onChange={e => setBinding(e.target.value as Binding)}>
            {Object.entries(BINDING_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <Options label="Get your prints" value={method} change={setMethod} choices={[["pickup", "Pickup"], ["delivery", "Delivery"]]} />
      </section>
      <section aria-label="Estimate" className="min-w-0 overflow-hidden rounded-3xl border border-slate-200 bg-white text-sm shadow-sm">
        <div className="bg-gradient-to-br from-indigo-600 to-violet-700 p-5 text-white">
          <h2 className="text-xs font-bold uppercase tracking-widest text-indigo-100">Estimated total</h2>
          <output aria-label="Estimated total" className="mt-1 block wrap-anywhere font-display text-3xl font-extrabold tracking-tight">
            {bill ? inr(bill.total) : "—"}
          </output>
          {bill && <p className="mt-2 flex items-center gap-1.5 text-xs text-indigo-100">
            <Layers aria-hidden="true" className="size-4" />
            {spec.billablePages * spec.copies} printed pages · {sheets} {sheets === 1 ? "sheet" : "sheets"}
          </p>}
        </div>
        {bill && <div className="space-y-4 p-4 sm:p-5">
          <dl className="space-y-2 text-slate-600">
            {[
              [`Print · ${inr(ratePerPage(colorMode, sides, paperType, rates))}/pg`, inr(bill.subtotal - bill.bindingTotal)],
              ["Finishing", inr(bill.bindingTotal)],
              ["Delivery", inr(bill.deliveryFee)],
              [`GST (${rates.gstPercent}%)`, inr(bill.gst)],
            ].map(([label, amount]) => (
              <div key={label} className="flex flex-wrap justify-between gap-1"><dt>{label}</dt><dd className="font-mono font-semibold text-slate-900">{amount}</dd></div>
            ))}
          </dl>
          {duplex && duplex.total < bill.total && (
            <button type="button" onClick={() => setSides("double")} className="flex w-full items-center justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-left text-xs font-bold text-emerald-800 hover:bg-emerald-100">
              Save {inr(bill.total - duplex.total)} with double-sided printing <ArrowRight className="size-4 shrink-0" />
            </button>
          )}
          <p className="text-xs leading-relaxed text-slate-500">Checkout confirms the final price using the pages you select in your file.</p>
          {bill.total > 9_999_999 ? <p role="alert">This exceeds the order limit. Split your job into smaller orders.</p> : (
            <>
              <EstimateCopy key={summary} summary={summary} />
              {preferred && status === "ready" && <Link href="/" className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 font-bold text-white">Start a new order <ArrowRight className="size-4" /></Link>}
            </>
          )}
          {status === "ready" && !preferred && <p className="text-xs text-slate-600">Ordering is paused. You can still compare and copy prices.</p>}
        </div>}
      </section>
    </div>
  );
}
