"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import {
  UploadCloud, FileText, FileImage, FileType2, Minus, Plus, Trash2,
  MapPin, Bike, Store, ChevronDown, Loader2, Sparkles,
  Lock, ArrowRight, CheckCircle2, AlertCircle, SlidersHorizontal,
  Navigation, Crosshair, Calculator,
} from "lucide-react";
import { lookupAddress, useGeolocation, formatDistance, rankHubsByDistance, pickNearestHub } from "@/lib/geo";
import {
  BINDING_LABELS, DEFAULT_RATES, computeBill, inr, inrShort, itemTotal, parsePageRange,
  type Binding, type ColorMode, type Orientation, type PaperType, type Rates, type Sides,
} from "@/lib/pricing";
import { ACCEPTED_EXT, MAX_FILE_BYTES, MAX_TOTAL_FILE_BYTES, MAX_FILES, detectPages, fileKind, fileThumbnail } from "@/lib/pdfParser";
import { ApiError, fetchRates, createOrder, type Hub } from "@/lib/api";
import { refreshHubs, selectHub, useStorefront } from "@/lib/storefront";
import { AvailabilityNotice } from "@/components/AvailabilityNotice";
import { OrderReview, type ReviewedOrder } from "@/components/OrderReview";
import { normalizePhone } from "@/lib/customer";
import { makeSamplePdf } from "@/lib/samplePdf";
import { UpiPaymentModal } from "@/components/UpiPaymentModal";
import type { Order } from "@/types/print";

interface UiFile {
  key: string;
  file: File;
  name: string;
  pages: number | null;
  thumb: string | null;
  error: string | null;
  pageRange: string;
  rangeError: boolean;
  colorMode: ColorMode;
  sides: Sides;
  paperType: PaperType;
  orientation: Orientation;
  binding: Binding;
  copies: number;
}

const ACCEPT_ATTR = ACCEPTED_EXT.map(e => "." + e).join(",");

function Seg<T extends string>({ value, onChange, options, size = "md" }: {
  value: T; onChange: (v: T) => void; options: { v: T; label: string; sub?: string }[]; size?: "md" | "sm";
}) {
  return (
    <div className="flex rounded-xl bg-slate-100 p-1 gap-1" role="group">
      {options.map(o => {
        const on = value === o.v;
        return (
          <button key={o.v} type="button" onClick={() => onChange(o.v)} aria-pressed={on}
            className={`relative flex-1 rounded-lg ${size === "sm" ? "px-2 py-1.5" : "px-2 py-2"} text-center transition ${
              on ? "bg-white shadow-sm ring-1 ring-indigo-200" : "hover:bg-white/60"}`}>
            <span className={`block text-xs font-bold ${on ? "text-[#4F46E5]" : "text-slate-600"}`}>{o.label}</span>
            {o.sub && <span className={`block text-[10px] font-mono ${on ? "text-indigo-500" : "text-slate-400"}`}>{o.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

function KindIcon({ name }: { name: string }) {
  const k = fileKind(name);
  if (k === "pdf") return <FileText className="size-5" />;
  if (k === "image") return <FileImage className="size-5" />;
  return <FileType2 className="size-5" />;
}

export default function HomePage() {
  const router = useRouter();
  const [rates, setRates] = useState<Rates>(DEFAULT_RATES);
  const { hubs, preferred, status: shopStatus } = useStorefront();
  const [review, setReview] = useState<ReviewedOrder | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [files, setFiles] = useState<UiFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [fulfillment, setFulfillment] = useState<"pickup" | "delivery">("pickup");
  const [hubId, setHubId] = useState<string>("");
  const [shareLocation, setShareLocation] = useState(false);
  const [locatedAddress, setLocatedAddress] = useState("");
  const [lookupStatus, setLookupStatus] = useState<"idle" | "pending" | "done" | "failed">("idle");
  const manualAddress = useRef(false);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [configReady, setConfigReady] = useState(false);
  const [configLoading, setConfigLoading] = useState(true);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sampleBusy, setSampleBusy] = useState(false);
  const [payOrder, setPayOrder] = useState<Order | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const addingFiles = useRef(false);
  const fileState = useRef(files);
  useEffect(() => { fileState.current = files; }, [files]);
  useEffect(() => () => {
    fileState.current.forEach(file => { if (file.thumb?.startsWith("blob:")) URL.revokeObjectURL(file.thumb); });
  }, []);

  const rateRequest = useRef(0);
  const loadConfiguration = useCallback(() => {
    const request = ++rateRequest.current;
    return fetchRates().then(currentRates => {
      if (request !== rateRequest.current) return;
      setRates(currentRates);
      setConfigReady(true);
    }).catch(() => {
      if (request === rateRequest.current) setConfigReady(false);
    }).finally(() => {
      if (request === rateRequest.current) setConfigLoading(false);
    });
  }, []);
  const retryConfiguration = () => Promise.all([refreshHubs(), loadConfiguration()]);
  useEffect(() => {
    void loadConfiguration().then(() => {
      try {
        const savedName = localStorage.getItem("velox_name"); if (savedName) setName(value => value || savedName);
        const savedPhone = localStorage.getItem("velox_phone"); if (savedPhone) setPhone(value => value || savedPhone);
      } catch { /* Ordering works without browser storage. */ }
    });
    const refresh = () => { if (document.visibilityState === "visible") void loadConfiguration(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [loadConfiguration]);

  const { loc, status: locStatus, error: locError, request: requestLocation } = useGeolocation();
  function locate() {
    setShareLocation(false);
    setUserPickedHub(false);
    setLocatedAddress("");
    setLookupStatus("idle");
    if (!manualAddress.current) setAddress("");
    requestLocation(async fix => {
      setLookupStatus("pending");
      try {
        const result = await lookupAddress(fix);
        setLocatedAddress(result);
        if (!manualAddress.current && result.length <= 450) setAddress(result);
        setLookupStatus("done");
      } catch {
        setLookupStatus("failed");
      }
    });
  }

  const [userPickedHub, setUserPickedHub] = useState(false);

  useEffect(() => {
    const changed = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (hubs.some(hub => hub.id === id && hub.is_active && hub.store_status !== "closed")) { setUserPickedHub(true); setHubId(id); }
    };
    window.addEventListener("velox-hub-changed", changed);
    return () => window.removeEventListener("velox-hub-changed", changed);
  }, [hubs]);

  const ranked = useMemo(() => rankHubsByDistance(hubs, loc), [hubs, loc]);
  const hubsRanked = useMemo(() => ranked.map(entry => entry.hub), [ranked]);
  const distOf = useCallback((hub: Hub) => ranked.find(entry => entry.hub.id === hub.id)?.dist ?? null, [ranked]);

  // Derive the GPS default without a second render; an explicit choice takes precedence.
  const effectiveHubId = userPickedHub ? hubId : (loc && pickNearestHub(ranked)?.id) || preferred?.id || "";

  useEffect(() => {
    if (!userPickedHub && loc && effectiveHubId && effectiveHubId !== preferred?.id) selectHub(effectiveHubId, false);
  }, [userPickedHub, loc, effectiveHubId, preferred?.id]);

  const specs = useMemo(() => files.map(f => {
    const pages = parsePageRange(f.pageRange, f.pages ?? 1);
    return {
      colorMode: f.colorMode, sides: f.sides, paperType: f.paperType, binding: f.binding,
      copies: f.copies, billablePages: pages?.length ?? 0,
    };
  }), [files]);

  const bill = useMemo(() => computeBill(specs, fulfillment, rates.gstPercent > 0, rates), [specs, fulfillment, rates]);
  const totals = useMemo(() => ({
    files: files.length,
    pages: specs.reduce((s, x) => s + x.billablePages * x.copies, 0),
  }), [files.length, specs]);

  const hub = hubs.find(h => h.id === effectiveHubId);
  const missing = !configReady ? "Load current shop prices to continue"
    : !hub || !hub.is_active || hub.store_status === "closed" ? "Select an available print hub"
    : !files.length ? "Add a file to start"
    : files.some(f => f.error) ? "Remove or replace the unreadable file"
    : files.some(f => f.rangeError) ? "Fix the highlighted page range"
    : files.some(f => f.pages === null) ? "Counting pages…"
    : name.trim().length < 2 ? "Add your name"
    : (!/^\d{10}$/.test(normalizePhone(phone)) || /^(\d)\1{9}$/.test(normalizePhone(phone))) ? "Add a valid 10-digit phone"
    : fulfillment === "delivery" && address.trim().replace(/\s+/g, " ").length < 10 ? "Add delivery address"
    : null;
  const readyToReview = !missing;

  async function addFiles(list: FileList | File[]) {
    if (addingFiles.current) { setError("Please wait for the current files to finish loading."); return; }
    addingFiles.current = true;
    const errors: string[] = [];
    const incoming = [...list];
    let totalBytes = files.reduce((sum, file) => sum + file.file.size, 0);
    const accepted: File[] = [];
    for (const file of incoming) {
      if (files.length + accepted.length >= MAX_FILES) { errors.push(`A maximum of ${MAX_FILES} files is allowed.`); break; }
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!ACCEPTED_EXT.includes(ext)) { errors.push(`"${file.name}" is not supported. Export documents as PDF first.`); continue; }
      if (!file.size) { errors.push(`"${file.name}" is empty.`); continue; }
      if (file.size > MAX_FILE_BYTES || totalBytes + file.size > MAX_TOTAL_FILE_BYTES) {
        errors.push(`"${file.name}" exceeds the 4 MB total upload limit. Compress it or place a separate order.`); continue;
      }
      totalBytes += file.size; accepted.push(file);
    }
    setError(errors.length ? errors.join(" ") : null);
    if (!accepted.length) { addingFiles.current = false; return; }
    const stamped: UiFile[] = accepted.map(file => ({
      key: crypto.randomUUID(), file, name: file.name, pages: null,
      thumb: null, error: null, pageRange: "all", rangeError: false,
      colorMode: "bw", sides: "single", paperType: "A4-75", orientation: "auto", binding: "loose", copies: 1,
    }));
    setFiles(previous => [...previous, ...stamped]);
    setExpanded(stamped[0].key);
    try {
      await Promise.all(stamped.map(async stampedFile => {
        try {
          const pages = await detectPages(stampedFile.file);
          setFiles(previous => previous.map(file => file.key === stampedFile.key ? { ...file, pages } : file));
          const thumb = await fileThumbnail(stampedFile.file);
          setFiles(previous => {
            if (!previous.some(file => file.key === stampedFile.key)) {
              if (thumb?.startsWith("blob:")) URL.revokeObjectURL(thumb);
              return previous;
            }
            return previous.map(file => file.key === stampedFile.key ? { ...file, thumb } : file);
          });
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "This file could not be read.";
          setFiles(previous => previous.map(file => file.key === stampedFile.key ? { ...file, pages: 0, error: message } : file));
        }
      }));
    } finally { addingFiles.current = false; }
  }

  function patch(key: string, p: Partial<UiFile>) {
    setFiles(prev => prev.map(f => {
      if (f.key !== key) return f;
      const next = { ...f, ...p };
      if (p.pageRange !== undefined) next.rangeError = !parsePageRange(p.pageRange, f.pages ?? 1);
      return next;
    }));
  }

  function removeFile(key: string) {
    setFiles(prev => {
      const f = prev.find(x => x.key === key);
      if (f?.thumb?.startsWith("blob:")) URL.revokeObjectURL(f.thumb);
      return prev.filter(x => x.key !== key);
    });
  }

  const applyToAll = () => {
    if (!expanded) return;
    const src = files.find(f => f.key === expanded);
    if (!src) return;
    setFiles(prev => prev.map(f => ({ ...f, colorMode: src.colorMode, sides: src.sides, paperType: src.paperType, binding: src.binding, copies: src.copies, orientation: src.orientation })));
  };

  async function loadSample() {
    if (sampleBusy) return;
    setSampleBusy(true);
    try { await addFiles([await makeSamplePdf(14)]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create the sample PDF."); }
    finally { setSampleBusy(false); }
  }

  function reviewOrder() {
    if (!readyToReview || !hub || placing) return;
    setError(null);
    setCheckoutError(null);
    const items = files.map((f, i) => ({
      id: crypto.randomUUID(), fileName: f.name, storagePath: null,
      detectedPages: f.pages ?? 1, pageRange: f.pageRange,
      billablePages: specs[i].billablePages, colorMode: f.colorMode, sides: f.sides,
      paperType: f.paperType, orientation: f.orientation, binding: f.binding,
      copies: f.copies, itemTotal: itemTotal(specs[i], rates), isFilePurged: false,
    }));
    setReview({
      hub, bill, uploads: files.map((f, i) => ({ itemId: items[i].id, file: f.file })),
      payload: {
        retryKey: Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join(""),
        customerName: name.trim(), customerPhone: normalizePhone(phone), hubId: hub.id,
        fulfillmentType: fulfillment, expectedTotalPaise: Math.round(bill.total * 100),
        deliveryAddress: fulfillment === "delivery" ? `${address.trim().replace(/\s+/g, " ")}${loc && shareLocation ? ` · GPS ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}` : ""}` : null,
        items,
      },
    });
  }

  const changed = !readyToReview || !review || !hub || review.hub.id !== hub.id || review.hub.address !== hub.address
    || review.hub.name !== hub.name || review.bill.total !== bill.total;

  async function placeOrder() {
    if (!review || (changed && !uncertain) || placing) return;
    setPlacing(true);
    try {
      const order = await createOrder(review.payload, review.uploads);
      try {
        localStorage.setItem("velox_name", review.payload.customerName);
        localStorage.setItem("velox_phone", review.payload.customerPhone);
        localStorage.setItem("velox_hub", review.hub.id);
      } catch { /* Preferences are optional. */ }
      setCheckoutError(null);
      setPayOrder(order);
      setReview(null);
      setUncertain(false);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status >= 500 || e.status === 429) {
        setUncertain(true);
        setCheckoutError(e instanceof ApiError && e.status === 429
          ? e.message : "We couldn’t confirm the order. Retry this same checkout to avoid a duplicate. If you leave, check with the shop before ordering again.");
        return;
      }
      setUncertain(false);
      setReview(null);
      setCheckoutError(e.message);
      if (e.status === 409) await retryConfiguration();
    } finally {
      setPlacing(false);
    }
  }

  if (!payOrder && !placing && !uncertain && (!configReady || !preferred)) return (
    <AvailabilityNotice loading={configLoading || shopStatus === "loading"} failed={!configReady || shopStatus === "error"}
      retry={retryConfiguration} hasDraft={files.length > 0} />
  );

  return (
    <div className="space-y-4 min-w-0">
      {/* Hero */}
      <section className="rounded-3xl bg-gradient-to-br from-[#4F46E5] via-indigo-600 to-violet-700 text-white p-5 sm:p-6 relative overflow-hidden">
        <div className="absolute -right-10 -top-12 size-44 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -left-8 bottom-0 size-32 rounded-full bg-emerald-400/20 blur-2xl" />
        <div className="relative">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide">
            <Sparkles className="size-3.5" /> Print orders · pickup or delivery
          </span>
          <h1 className="font-display text-2xl sm:text-[2rem] leading-tight font-extrabold tracking-tight mt-2">
            Print in minutes,<br className="sm:hidden" /> not queues.
          </h1>
          <p className="mt-1.5 text-sm text-indigo-100 max-w-md">
            Choose your print settings and shop. Collect with a 4-digit PIN or get your order delivered nearby.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1"><Lock className="size-3" /> Private files · deleted after handover</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 font-mono">B&amp;W {inrShort(rates.bwSingle)}/pg</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 font-mono">Color {inrShort(rates.colorSingle)}/pg</span>
            {!files.length && <Link href="/estimate" className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 font-bold text-indigo-700">
              <Calculator className="size-3.5" /> Estimate print cost
            </Link>}
          </div>
        </div>
      </section>

      {/* Upload dropzone */}
      <div
        role="button" tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); inputRef.current?.click(); } }}
        onDragOver={e => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={e => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
        className={`relative rounded-3xl border-2 border-dashed bg-white px-5 py-8 text-center cursor-pointer transition-all duration-200 ${
          dragOver ? "border-[#4F46E5] bg-indigo-50/70 scale-[1.005] shadow-lg shadow-indigo-100" : "border-slate-300 hover:border-indigo-400 hover:bg-slate-50/60"}`}>
        <input ref={inputRef} type="file" multiple accept={ACCEPT_ATTR} className="sr-only" aria-label="Upload documents"
          onChange={e => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
        <div className={`mx-auto grid place-items-center size-14 rounded-2xl transition ${dragOver ? "bg-[#4F46E5] text-white" : "bg-indigo-50 text-[#4F46E5]"}`}>
          <UploadCloud className="size-7" />
        </div>
        <p className="mt-3 font-display font-extrabold text-lg">{dragOver ? "Drop to upload" : "Drop files here, or tap to upload"}</p>
        <p className="text-xs text-slate-500 mt-0.5">PDF · PNG · JPG — export Word documents as PDF</p>
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
          <span className="size-1.5 rounded-full bg-emerald-500" /> 4 MB total per order · up to 20 files
        </div>
        <div className="mt-3">
          <button type="button" disabled={sampleBusy}
            onClick={e => { e.stopPropagation(); loadSample(); }}
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-white px-3.5 py-2 text-xs font-bold text-[#4F46E5] hover:bg-indigo-50 disabled:opacity-60 transition">
            {sampleBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            Try with Sample 14-Page PDF
          </button>
        </div>
      </div>

      {error && (
        <p className="flex items-center gap-2 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2">
          <AlertCircle className="size-4 shrink-0" /> {error}
        </p>
      )}

      {/* File cards */}
      <div className="space-y-3 min-w-0">
        <AnimatePresence initial={false}>
          {files.map((f, i) => {
            const spec = specs[i];
            const total = itemTotal(spec, rates);
            const open = expanded === f.key;
            const pagesLabel = f.error ? "Unreadable file" : f.pages === null ? "Counting…" : `${f.pages} Page${f.pages > 1 ? "s" : ""}`;
            return (
              <motion.article key={f.key} layout initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 30, transition: { duration: 0.18 } }}
                className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm overflow-hidden min-w-0">
                {/* Card header */}
                <div className="flex items-center gap-3 p-3">
                  {f.thumb
                    ? <Image unoptimized width={48} height={48} src={f.thumb} alt="" className="size-12 rounded-xl object-cover border border-slate-200 shrink-0 bg-white" />
                    : <span className={`grid place-items-center size-12 rounded-xl shrink-0 ${fileKind(f.name) === "pdf" ? "bg-red-50 text-red-500" : "bg-indigo-50 text-[#4F46E5]"}`}>
                        <KindIcon name={f.name} />
                      </span>}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold">{f.name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-600">
                        {f.pages === null ? <Loader2 className="size-2.5 animate-spin" /> : null}{pagesLabel}
                      </span>
                      {spec.billablePages !== (f.pages ?? 0) && (
                        <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-mono font-bold text-amber-700 border border-amber-200">
                          {spec.billablePages} billable
                        </span>
                      )}
                      <span className="rounded-md bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600">{f.copies} cop{f.copies > 1 ? "ies" : "y"}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-extrabold">{inr(total)}</p>
                    <p className="text-[10px] text-slate-400">subtotal</p>
                  </div>
                  <button type="button" onClick={() => removeFile(f.key)} aria-label={`Remove ${f.name}`}
                    className="grid place-items-center size-8 rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600 shrink-0 transition">
                    <Trash2 className="size-4" />
                  </button>
                </div>

                {f.error && <p role="alert" className="px-3 pb-3 text-xs font-semibold text-red-700">{f.error}</p>}

                {/* Always-visible quick toggles */}
                <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Colour</p>
                    <Seg value={f.colorMode} onChange={v => patch(f.key, { colorMode: v })}
                      options={[
                        { v: "bw" as ColorMode, label: "B&W", sub: `${inrShort(rates.bwSingle)}/pg` },
                        { v: "color" as ColorMode, label: "Color", sub: `${inrShort(rates.colorSingle)}/pg` },
                      ]} />
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Sides</p>
                    <Seg value={f.sides} onChange={v => patch(f.key, { sides: v })}
                      options={[
                        { v: "single" as Sides, label: "Single-Sided" },
                        { v: "double" as Sides, label: "Double-Sided", sub: "Duplex" },
                      ]} />
                  </div>
                </div>

                {/* Copies stepper + advanced toggle */}
                <div className="px-3 pb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center rounded-xl border border-[#E2E8F0] overflow-hidden bg-white">
                    <button type="button" aria-label="Fewer copies" onClick={() => patch(f.key, { copies: Math.max(1, f.copies - 1) })}
                      className="px-3 py-2.5 hover:bg-slate-100 active:scale-95 transition"><Minus className="size-4" /></button>
                    <span className="w-10 text-center font-mono font-extrabold">{f.copies}</span>
                    <button type="button" aria-label="More copies" onClick={() => patch(f.key, { copies: Math.min(100, f.copies + 1) })}
                      className="px-3 py-2.5 hover:bg-slate-100 active:scale-95 transition"><Plus className="size-4" /></button>
                  </div>
                  <button type="button" onClick={() => setExpanded(open ? null : f.key)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-xs font-bold text-slate-600 hover:border-indigo-300 hover:text-[#4F46E5] transition">
                    <SlidersHorizontal className="size-3.5" /> Advanced
                    <ChevronDown className={`size-3.5 transition ${open ? "rotate-180" : ""}`} />
                  </button>
                </div>

                {/* Advanced options */}
                <AnimatePresence initial={false}>
                  {open && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.22, ease: "easeOut" }} className="overflow-hidden">
                      <div className="border-t border-slate-100 bg-slate-50/70 p-3 space-y-3">
                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Paper</p>
                          <div className="flex flex-wrap gap-1.5">
                            {([["A4-75", "A4 75 GSM"], ["A4-100", "A4 100 GSM Bond"], ["A3", "A3"], ["glossy", "Glossy"]] as [PaperType, string][]).map(([v, label]) => (
                              <button key={v} type="button" onClick={() => patch(f.key, { paperType: v })}
                                className={`rounded-full px-3 py-1.5 text-[11px] font-bold border transition ${
                                  f.paperType === v ? "bg-[#4F46E5] text-white border-[#4F46E5]" : "bg-white text-slate-600 border-[#E2E8F0] hover:border-indigo-300"}`}>
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Page range</p>
                            <input maxLength={1000} aria-label={`Pages to print from ${f.name}`} value={f.pageRange} onChange={e => patch(f.key, { pageRange: e.target.value })}
                              placeholder="All pages" inputMode="text"
                              className={`w-full rounded-xl border px-3 py-2 text-sm font-mono bg-white outline-none transition focus:ring-2 ${
                                f.rangeError ? "border-red-400 text-red-700 focus:ring-red-100" : "border-[#E2E8F0] focus:border-indigo-400 focus:ring-indigo-100"}`} />
                            <p className={`text-[10px] mt-1 flex items-center gap-1 ${f.rangeError ? "text-red-600 font-bold" : "text-slate-400"}`}>
                              {f.rangeError ? <><AlertCircle className="size-3" /> Invalid — try 1-5, 8</> : <>e.g. 1-5, 8, 12-15</>}
                            </p>
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Orientation</p>
                            <select value={f.orientation} onChange={e => patch(f.key, { orientation: e.target.value as Orientation })}
                              className="w-full rounded-xl border border-[#E2E8F0] bg-white px-2.5 py-2 text-sm font-semibold outline-none focus:border-indigo-400">
                              <option value="auto">Auto-fit</option>
                              <option value="portrait">Portrait</option>
                              <option value="landscape">Landscape</option>
                            </select>
                          </div>
                        </div>

                        <div>
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">Finishing</p>
                          <div className="flex flex-wrap gap-1.5">
                            {(Object.keys(BINDING_LABELS) as Binding[]).map(b => (
                              <button key={b} type="button" onClick={() => patch(f.key, { binding: b })}
                                className={`rounded-full px-3 py-1.5 text-[11px] font-bold border transition ${
                                  f.binding === b ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-[#E2E8F0] hover:border-slate-400"}`}>
                                {b === "loose" ? "Loose" : b === "staple" ? "Corner Staple" : BINDING_LABELS[b]}
                                {b === "spiral" && <span className="font-mono"> +{inrShort(rates.bindingSpiral)}/copy</span>}
                                {b === "soft" && <span className="font-mono"> +{inrShort(rates.bindingSoft)}/copy</span>}
                                {b === "lamination" && <span className="font-mono"> +{inrShort(rates.laminationPerSheet)}/pg</span>}
                              </button>
                            ))}
                          </div>
                        </div>

                        {files.length > 1 && (
                          <button type="button" onClick={applyToAll}
                            className="text-[11px] font-bold text-[#4F46E5] underline underline-offset-2 hover:text-indigo-700">
                            Apply these settings to all files
                          </button>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.article>
            );
          })}
        </AnimatePresence>
      </div>

      {/* Fulfillment + customer */}
      <section className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4 space-y-3 min-w-0">
        <h2 className="font-display font-extrabold text-base">Delivery & details</h2>
        <div className="grid grid-cols-2 gap-2">
          {([
            ["pickup", Store, "Express Pickup", "Free pickup"],
            ["delivery", Bike, "Hyperlocal Delivery", `+${inrShort(rates.deliveryFee)}`],
          ] as const).map(([v, Icon, label, sub]) => (
            <button key={v} type="button" onClick={() => setFulfillment(v)}
              className={`rounded-2xl border-2 p-3 text-left transition ${fulfillment === v ? "border-[#4F46E5] bg-indigo-50/70" : "border-[#E2E8F0] hover:border-indigo-200"}`}>
              <Icon className={`size-5 mb-1 ${fulfillment === v ? "text-[#4F46E5]" : "text-slate-400"}`} />
              <span className={`block text-sm font-bold ${fulfillment === v ? "text-indigo-900" : "text-slate-800"}`}>{label}</span>
              <span className={`block text-[11px] font-mono ${fulfillment === v ? "text-indigo-600" : "text-slate-500"}`}>{sub}</span>
            </button>
          ))}
        </div>

        {/* Location row */}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={locate}
            disabled={locStatus === "locating" || lookupStatus === "pending"}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#4F46E5] text-white px-3 py-1.5 text-xs font-bold hover:bg-[#4338CA] disabled:opacity-60 transition">
            {locStatus === "locating" ? <Loader2 className="size-3.5 animate-spin" /> : <Crosshair className="size-3.5" />}
            {loc ? "Update my location" : "Use my location"}
          </button>
          {loc && locStatus === "granted" && (
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-1">
              <Navigation className="size-3" /> Accuracy ±{Math.ceil(loc.accuracy)} m
            </span>
          )}
          {loc && (
            <a className="text-xs font-semibold text-indigo-700 underline" target="_blank" rel="noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${loc.lat},${loc.lng}`}>
              Check pin in Google Maps
            </a>
          )}
        </div>
        <p className="text-xs text-slate-500">
          Using your location sends coordinates to OpenStreetMap for address lookup.{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">© OpenStreetMap contributors</a>
        </p>
        <div role="status" className="text-sm text-slate-700">
          {lookupStatus === "pending" && "Finding your address…"}
          {lookupStatus === "failed" && "We couldn’t find a street address. Try again or enter your delivery address manually."}
          {locatedAddress && (
            <div className="rounded-xl bg-indigo-50 p-3">
              <strong>Detected address</strong>
              <p className="break-words">{locatedAddress}</p>
              <p className="mt-1 text-xs">Check the address and add your house or flat number for delivery.</p>
              {address !== locatedAddress && locatedAddress.length <= 450 && (
                <button type="button" className="mt-2 font-semibold text-indigo-700 underline"
                  onClick={() => { manualAddress.current = false; setAddress(locatedAddress); }}>
                  Use this delivery address
                </button>
              )}
            </div>
          )}
        </div>
        {loc && loc.accuracy > 100 && (
          <p role="status" className="text-xs text-amber-800">
            Approximate location. Enable precise location on your device and update your location before sharing.
          </p>
        )}
        {locError && (
          <p className="flex items-start gap-1.5 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
            <AlertCircle className="size-3.5 shrink-0 mt-px" /> {locError}
          </p>
        )}

        <div className="space-y-2">
          <p className="text-[11px] font-bold text-slate-500">{fulfillment === "pickup" ? "Pickup hub" : "Print hub preparing your delivery"}</p>
            {hubsRanked.map((h, idx) => {
              const d = distOf(h);
              const isNearest = d !== null && idx === 0;
              return (
              <label key={h.id} className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer transition min-w-0 ${
                effectiveHubId === h.id ? "border-[#10B981] bg-emerald-50/60 ring-1 ring-emerald-200" : "border-[#E2E8F0] hover:border-slate-300"}`}>
                <input type="radio" name="hub" disabled={!h.is_active || h.store_status === "closed"} checked={effectiveHubId === h.id} onChange={() => selectHub(h.id)} className="accent-emerald-600 size-4 shrink-0" />
                <MapPin className="size-4 text-slate-400 shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-bold truncate">{h.name}
                    {isNearest && <span className="ml-1.5 align-middle text-[9px] font-extrabold uppercase tracking-wide bg-[#4F46E5] text-white rounded-full px-1.5 py-0.5">Nearest</span>}
                  </span>
                  <span className="block text-[11px] text-slate-500 truncate">{h.address}{d !== null ? ` · ${formatDistance(d)} away` : ""}</span>
                </span>
                <span className={`text-[10px] font-bold px-2 py-1 rounded-full shrink-0 font-mono ${
                  h.store_status === "open" ? "bg-emerald-100 text-emerald-800" : h.store_status === "busy" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-700"}`}>
                  {h.store_status === "open" ? `~${h.avg_wait_mins} min` : h.store_status === "busy" ? `Busy ~${h.avg_wait_mins}m` : "Closed"}
                </span>
              </label>
              );
            })}
        </div>
        {fulfillment === "delivery" && (
          <div className="space-y-1.5">
            <textarea aria-label="Delivery address" value={address} onChange={e => { manualAddress.current = !!e.target.value.trim(); setAddress(e.target.value); }} rows={2}
              placeholder="Delivery address — hostel, block, landmark…" maxLength={450}
              className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
            {loc ? (
              <label className="inline-flex items-start gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={shareLocation} onChange={event => setShareLocation(event.target.checked)} className="mt-0.5 accent-indigo-600" />
                Include GPS coordinates with delivery ({loc.lat.toFixed(5)}, {loc.lng.toFixed(5)} · ±{Math.round(loc.accuracy)}m)
              </label>
            ) : (
              <p className="text-[11px] text-slate-400">Include a block or landmark. Use your location above to optionally share coordinates.</p>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="min-w-0">
            <label htmlFor="customer-name" className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Your name</label>
            <input id="customer-name" value={name} onChange={e => setName(e.target.value)} placeholder="Aarav Sharma" autoComplete="name" maxLength={100}
              className="mt-1 w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
          <div className="min-w-0">
            <label htmlFor="customer-phone" className="text-[10px] font-bold uppercase tracking-wider text-slate-400">WhatsApp / Phone</label>
            <input id="customer-phone" value={phone} onChange={e => setPhone(e.target.value.replace(/[^\d+\s]/g, ""))} placeholder="98765 43210" inputMode="tel" autoComplete="tel" maxLength={18}
              className="mt-1 w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" />
          </div>
        </div>

        {rates.gstPercent > 0 && (
          <p className="flex justify-between text-sm text-slate-600"><span>GST ({rates.gstPercent}%)</span><span className="font-mono">{inr(bill.gst)}</span></p>
        )}
      </section>

      {/* Itemized bill */}
      <section className="rounded-2xl bg-white border border-[#E2E8F0] shadow-sm p-4">
        <h2 className="font-display font-extrabold text-base mb-2">Bill summary</h2>
        <dl className="text-sm space-y-1.5 text-slate-600">
          <div className="flex justify-between"><dt>Print charges</dt><dd className="font-mono">{inr(bill.subtotal - bill.bindingTotal)}</dd></div>
          <div className="flex justify-between"><dt>Binding / finishing</dt><dd className="font-mono">{inr(bill.bindingTotal)}</dd></div>
          {fulfillment === "delivery" && <div className="flex justify-between"><dt>Delivery</dt><dd className="font-mono">{inr(bill.deliveryFee)}</dd></div>}
          {rates.gstPercent > 0 && <div className="flex justify-between"><dt>GST</dt><dd className="font-mono">{inr(bill.gst)}</dd></div>}
          <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-extrabold text-slate-900">
            <dt>Total</dt><dd className="font-mono">{inr(bill.total)}</dd>
          </div>
        </dl>
      </section>

      {/* Sticky checkout dock */}
      <div className="fixed bottom-0 inset-x-0 z-30 border-t border-[#E2E8F0] bg-white/95 backdrop-blur px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(15,23,42,0.08)]">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-slate-500 font-mono truncate">
                {totals.files ? `${totals.files} File${totals.files > 1 ? "s" : ""} • ${totals.pages} Total Pages` : "No files yet"}
                {fulfillment === "pickup" && hub ? ` • ${hub.name}` : fulfillment === "delivery" ? " • Delivery" : ""}
              </p>
              <p className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                <Lock className="size-3 text-emerald-600" /> Files deleted after handover
              </p>
            </div>
            <p className="font-mono text-xl font-extrabold shrink-0">{inr(bill.total)}</p>
          </div>
          {checkoutError && !review && <p role="alert" className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{checkoutError}</p>}
          <button type="button" disabled={!readyToReview || placing} onClick={reviewOrder}
            className="group w-full rounded-2xl bg-[#4F46E5] hover:bg-[#4338CA] disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold py-3.5 text-base inline-flex items-center justify-center gap-2 active:scale-[0.995] transition shadow-lg shadow-indigo-200/60 disabled:shadow-none">
            {placing ? <><Loader2 className="size-5 animate-spin" /> Placing order…</>
              : <>{readyToReview ? `Review order · ${inrShort(bill.total)}` : "Complete details"} <ArrowRight className="size-5 transition group-hover:translate-x-0.5" /></>}
          </button>
          {missing && files.length > 0 && <p className="text-center text-[11px] text-slate-400 mt-1">{missing}</p>}
          {!files.length && (
            <p className="text-center text-[11px] text-slate-400 mt-1 inline-flex w-full justify-center items-center gap-1">
              <CheckCircle2 className="size-3" /> Add a file or try the sample PDF
            </p>
          )}
        </div>
      </div>

      {review && <OrderReview review={review} changed={changed} busy={placing} retryMessage={uncertain ? checkoutError : null}
        onEdit={() => { setReview(null); setUncertain(false); }} onPlace={placeOrder} />}
      <AnimatePresence>
        {payOrder && (
          <UpiPaymentModal justPlaced order={payOrder} onProofSubmitted={setPayOrder}
            onClose={() => { setPayOrder(null); router.push(`/order/${encodeURIComponent(payOrder.orderNumber)}`); }}
            onConfirmed={o => { router.push(`/order/${encodeURIComponent(o.orderNumber)}`); }} />
        )}
      </AnimatePresence>
    </div>
  );
}

