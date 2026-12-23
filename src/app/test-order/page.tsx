"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileText, LockKeyhole, UploadCloud } from "lucide-react";
import { BINDING_LABELS, PAPER_LABELS, computeBill, inr, parsePageRange,
  type ItemSpec, type Orientation, type Rates } from "@/lib/pricing";
import { detectPages, MAX_FILE_BYTES } from "@/lib/pdfParser";
import { TestOrderReceipt } from "@/components/TestReceipt";
import type { TestReceipt } from "@/lib/simulation";
import { makeSamplePdf } from "@/lib/samplePdf";

type Settings = Omit<ItemSpec, "billablePages"> & { orientation: Orientation; pageRange: string };
type Session = { simulation?: boolean; adminOrigin?: string | null; name: string; rates: Rates; expires: number };
type Receipt = { orderNumber: string; pickupPin: string; orderStatus: string };
const field = "mt-1.5 w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 focus:border-indigo-500";
const panel = "rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";
const options = {
  colorMode: { label: "Colour", values: { bw: "Black & white", color: "Colour" } },
  sides: { label: "Sides", values: { single: "Single-sided", double: "Double-sided" } },
  paperType: { label: "Paper", values: PAPER_LABELS },
  orientation: { label: "Orientation", values: { auto: "Automatic", portrait: "Portrait", landscape: "Landscape" } },
  binding: { label: "Finishing", values: BINDING_LABELS },
};

async function request<T>(pass: string, body?: FormData): Promise<T> {
  const response = await fetch(pass.startsWith("sim.") ? "/api/simulation" : "/api/test-orders", {
    method: body ? "POST" : "GET", cache: "no-store", headers: { "x-velox-test": pass }, body,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to load the private checkout.");
  return data;
}

export default function TestOrderPage() {
  const pass = useRef("");
  const [session, setSession] = useState<Session | null>(null);
  const [pdf, setPdf] = useState<{ file: File; pages: number } | null>(null);
  const [settings, setSettings] = useState<Settings>({ colorMode: "bw", sides: "single", paperType: "A4-75",
    orientation: "auto", binding: "loose", pageRange: "all", copies: 1 });
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);
  const [error, setError] = useState("");
  const [test, setTest] = useState<{ receipt: TestReceipt; pass: string } | null>(null);
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  useEffect(() => {
    let current = true;
    pass.current ||= window.location.hash.slice(1);
    window.history.replaceState(window.history.state, "", window.location.pathname);
    request<Session>(pass.current).then(data => { if (current) setSession(data); })
      .catch(e => { if (current) setError(e instanceof Error ? e.message : "Private link required."); });
    return () => { current = false; };
  }, []);

  async function choose(source: File | "sample") {
    setError(""); setBusy("reading"); setPdf(null);
    try {
      const file = source === "sample" ? await makeSamplePdf() : source;
      if (!/\.pdf$/i.test(file.name) || file.size > MAX_FILE_BYTES) throw new Error("Choose one PDF up to 4 MB.");
      const pages = await detectPages(file);
      setSettings(old => ({ ...old, pageRange: "all" }));
      setPdf({ file, pages });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not read your PDF."); }
    finally { setBusy(null); }
  }

  useEffect(() => {
    if (!session?.simulation) return;
    const timer = setTimeout(() => {
      pass.current = ""; setTest(null); setSession(null); setPdf(null);
      setError("Session expired. Renew the test link from admin.");
    }, Math.max(0, session.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session]);

  if (test && session?.simulation) return <TestOrderReceipt receipt={test.receipt} pass={test.pass}
    adminOrigin={session.adminOrigin ?? null} onReset={() => setTest(null)} />;

  if (!session) return <section className={panel}>
    <LockKeyhole className="mb-3 size-6 text-indigo-600" />
    <h1 className="text-xl font-bold">Private customer checkout</h1>
    <p className="mt-2 text-sm text-slate-600" role="status">{error || "Checking your test link…"}</p>
  </section>;

  if (receipt) return <section className={panel + " mx-auto max-w-xl space-y-4"}>
    <CheckCircle2 className="size-10 text-emerald-600" />
    <h1 className="text-2xl font-extrabold">Test order saved</h1>
    <p className="font-mono text-xl font-bold text-indigo-700">{receipt.orderNumber}</p>
    <p className="text-sm">₹0 charged · {session.name} · {receipt.orderStatus}</p>
    <div className="rounded-2xl bg-indigo-50 p-4">
      <p className="text-xs font-bold text-indigo-800">Test pickup PIN</p>
      <p className="font-mono text-2xl font-extrabold tracking-widest">{receipt.pickupPin}</p>
    </div>
    <p className="text-sm leading-relaxed">Save this PIN before closing the tab. In your admin tab, find the matching order and choose <strong>Approve to print</strong>. To finish and clear the PDF, mark it ready and use this PIN at handover.</p>
  </section>;

  const pages = pdf ? parsePageRange(settings.pageRange, pdf.pages) : null;
  const valid = pages?.length && Number.isInteger(settings.copies) && settings.copies >= 1 && settings.copies <= 100;
  const bill = valid ? computeBill([{ ...settings, billablePages: pages!.length }], fulfillment,
    session.rates.gstPercent > 0, session.rates) : null;

  async function submit() {
    if (!pdf || !bill || busy) return;
    setBusy("sending"); setError("");
    const form = new FormData();
    form.set("meta", JSON.stringify({ expectedTotalPaise: Math.round(bill.total * 100), items: [{ ...settings, id: "test" }] }));
    form.set("file_test", pdf.file);
    try {
      if (session?.simulation) {
        form.set("fulfillment", fulfillment);
        const receipt = await request<TestReceipt>(pass.current, form);
        if (pass.current) setTest({ receipt, pass: pass.current });
      } else {
        const created = await request<Receipt>(pass.current, form);
        pass.current = ""; setReceipt(created);
      }
      setPdf(null);
    } catch (e) {
      setError(e instanceof Error && !(e instanceof SyntaxError) && !(e instanceof TypeError)
        ? e.message : "Response interrupted. Retry with the same PDF and settings or check the queue.");
      request<Session>(pass.current).then(setSession).catch(() => {});
    } finally { setBusy(null); }
  }

  return <div className="mx-auto max-w-5xl space-y-5">
    <header>
      <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-800">
        <LockKeyhole className="size-3.5" /> {session.simulation ? "Test mode · Simulated payment" : `Private test · ${session.name} · Shop closed`}
      </p>
      <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Print a PDF</h1>
      <p className="mt-1 text-sm text-slate-600">{session.simulation ? "Test checkout" : "One test order"} · Submit by {new Date(session.expires).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} · No payment required</p>
    </header>
    <form onSubmit={e => { e.preventDefault(); void submit(); }} className="grid items-start gap-5 lg:grid-cols-[1fr_320px]">
      <fieldset disabled={!!busy} className={panel + " min-w-0 space-y-5"}>
        <label className="relative flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-indigo-200 bg-indigo-50/50 px-4 py-6 text-center hover:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-600">
          {pdf ? <FileText className="size-8 text-indigo-600" /> : <UploadCloud className="size-8 text-indigo-600" />}
          <strong className="max-w-full break-all text-sm">{busy === "reading" ? "Reading PDF…" : pdf?.file.name ?? "Choose a PDF"}</strong>
          <span className="text-xs text-slate-600">{pdf ? `${pdf.pages} pages · Choose another PDF` : "Up to 4 MB · Unlocked PDF only"}</span>
          <input type="file" aria-label="Upload test PDF" accept=".pdf,application/pdf" className="sr-only"
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void choose(file); }} />
        </label>
        <button type="button" className="text-sm font-bold text-indigo-700 hover:underline" onClick={() => void choose("sample")}>Use a 14-page sample PDF</button>
        <h2 className="text-base font-extrabold">Print settings</h2>
        <div className="grid gap-4 text-xs font-bold text-slate-600 sm:grid-cols-2">
          <label>Pages<input className={field} value={settings.pageRange} maxLength={1000} placeholder="all or 1-3, 5"
            onChange={e => setSettings({ ...settings, pageRange: e.target.value })} />
            <span className="mt-1 block font-normal">All pages or a range like 1-3, 5</span>
            {pdf && !pages?.length && <span className="block text-red-700">Choose pages between 1 and {pdf.pages}.</span>}
          </label>
          <label>Copies<input className={field} type="number" min={1} max={100} required value={settings.copies || ""}
            onChange={e => setSettings({ ...settings, copies: Number(e.target.value) })} /></label>
          {(Object.keys(options) as (keyof typeof options)[]).map(key => <label key={key}>{options[key].label}
            <select className={field} value={settings[key]} onChange={e => setSettings({ ...settings, [key]: e.target.value })}>
              {Object.entries(options[key].values).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>)}
        </div>
      </fieldset>
      <aside className={panel + " space-y-4"}>
        {session.simulation && <label className="block text-sm font-bold">Test fulfillment
          <select className={field} value={fulfillment} disabled={!!busy}
            onChange={e => setFulfillment(e.target.value === "delivery" ? "delivery" : "pickup")}>
            <option value="pickup">Pickup</option><option value="delivery">Delivery (simulated)</option>
          </select>
        </label>}
        <h2 className="font-extrabold">{fulfillment === "pickup" ? "Pickup" : "Delivery"} summary</h2>
        <div aria-live="polite" className="space-y-3 text-sm text-slate-600">
          <p>{pages ? `${pages.length} selected × ${settings.copies} copies` : "Select your PDF and pages"}</p>
          {bill && <>
            <p className="flex justify-between">Printing <span>{inr(bill.subtotal - bill.bindingTotal)}</span></p>
            <p className="flex justify-between">Finishing <span>{inr(bill.bindingTotal)}</span></p>
            {fulfillment === "delivery" && <p className="flex justify-between">Delivery <span>{inr(bill.deliveryFee)}</span></p>}
            {bill.gst > 0 && <p className="flex justify-between">GST <span>{inr(bill.gst)}</span></p>}
          </>}
          <p className="flex justify-between font-semibold">Regular price <span>{bill ? inr(bill.total) : "—"}</span></p>
          <p className="flex justify-between border-t border-slate-200 pt-4 text-lg font-extrabold text-slate-900">Test total <span>₹0.00</span></p>
        </div>
        <p className="text-xs leading-relaxed text-slate-600">{session.simulation ? "The server checks and discards your PDF. No real payment, print job or sale." : "Use a non-sensitive PDF. It goes to the real private queue. Approval changes its status without starting a printer."}</p>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <button disabled={!bill || !!busy} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500">
          {busy === "sending" ? "Uploading…" : session.simulation ? "Place test order" : "Place ₹0 test order"}
        </button>
      </aside>
    </form>
  </div>;
}
