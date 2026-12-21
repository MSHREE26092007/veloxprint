"use client";

import { useState } from "react";
import { Bike, Check, FileCheck2, IndianRupee, PackageCheck, Pause, Play, Printer, Store, X } from "lucide-react";
import type { FulfillmentType, Order } from "@/types/print";
import { PrintScene, type Stage } from "./PrintScene";
import styles from "./PrintScene.module.css";

function currentStage(order: Order): Stage {
  if (order.orderStatus === "collected") return "complete";
  if (order.orderStatus === "queued") return order.paymentStatus === "paid" ? "paid" : "placed";
  return order.orderStatus;
}

function journeySteps(method: FulfillmentType) {
  const delivery = method === "delivery";
  return [
    { id: "placed", label: "Placed", icon: FileCheck2, title: "Order received",
      live: "Save your PIN below. Printing starts after the shop confirms payment.",
      tour: "Place your order to send your files to the shop and get a private pass." },
    { id: "paid", label: "Paid", icon: IndianRupee, title: "In the print queue",
      live: "Payment confirmed. The shop will start your print job next.",
      tour: "Once the shop confirms payment, your order joins the print queue." },
    { id: "printing", label: "Printing", icon: Printer, title: "Printing your documents",
      live: "The shop is printing your files. This pass will update when they’re ready.",
      tour: "The shop prints the selected pages and prepares any binding or finishing." },
    { id: "ready", label: "Ready", icon: delivery ? Bike : Store, title: delivery ? "Ready for delivery" : "Ready for pickup",
      live: delivery ? "Your prints are ready for the delivery agent. Keep your PIN private until handover."
        : "Show your pass at the shop counter to collect your prints.",
      tour: delivery ? "The shop packs your prints for delivery to the address you provided."
        : "When your pass says ready, head to the print shop with your PIN." },
    { id: "complete", label: delivery ? "Delivered" : "Collected", icon: PackageCheck, title: delivery ? "Delivered" : "Collected",
      live: delivery ? "Delivery confirmed by PIN. Your receipt is below." : "Pickup confirmed by PIN. Your receipt is below.",
      tour: delivery ? "Share your PIN with the delivery agent only when you receive your prints."
        : "Show your PIN or QR code at the counter to finish pickup." },
  ] as const;
}

/** A tour never writes to the order. A new live stage remounts the player and ends any tour. */
export function OrderJourney({ order }: { order: Order }) {
  const stage = currentStage(order);
  return <Journey key={order.id + stage} method={order.fulfillmentType} live={stage} reviewing={!!order.upiProof} />;
}

export function JourneyDemo() {
  const [method, setMethod] = useState<FulfillmentType>("delivery");
  return (
    <section id="journey" aria-label="How it works" className="scroll-mt-32 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-extrabold tracking-tight">How it works</h2>
        <div className="inline-flex gap-1 rounded-full border border-slate-200 bg-slate-100 p-1">
          {(["pickup", "delivery"] as const).map(option => {
            const Icon = option === "delivery" ? Bike : Store;
            return <button key={option} type="button" aria-pressed={method === option} onClick={() => setMethod(option)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-slate-600 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm">
              <Icon className="size-4" aria-hidden="true" />{option === "delivery" ? "Delivery" : "Pickup"}
            </button>;
          })}
        </div>
      </div>
      <Journey key={method} method={method} />
    </section>
  );
}

function Journey({ method, live, reviewing }: { method: FulfillmentType; live?: Stage; reviewing?: boolean }) {
  const steps = journeySteps(method);
  const [tourIndex, setTourIndex] = useState<number | null>(live ? null : 2);
  const [playback, setPlayback] = useState<"idle" | "playing" | "paused">("idle");
  const [replay, setReplay] = useState(0);
  const preview = tourIndex !== null;
  const index = tourIndex ?? steps.findIndex(step => step.id === live);
  const step = steps[index];
  const last = index === steps.length - 1;

  function select(i: number | null, play = false) {
    setTourIndex(i);
    setPlayback(play ? "playing" : "idle");
    setReplay(n => n + 1);
  }

  function togglePlayback() {
    if (playback === "idle") select(0, true);
    else setPlayback(playback === "playing" ? "paused" : "playing");
  }

  function advanceTour() {
    if (playback !== "playing") return;
    if (!last) setTourIndex(index + 1);
    else {
      setPlayback("idle");
      if (live) setTourIndex(null);
    }
  }

  return (
    <section aria-label={live ? "Order progress" : "Journey preview"} className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm">
      {preview && live && (
        <div className="flex items-center justify-between gap-2 bg-indigo-700 px-4 py-1 text-xs font-bold text-white">
          <span>Journey preview</span>
          <button type="button" onClick={() => select(null)} className="inline-flex items-center gap-1 rounded-lg px-2 py-2 hover:bg-white/10">
            <X className="size-4" aria-hidden="true" /> Back to order
          </button>
        </div>
      )}
      <div key={`${step.id}-${replay}`} className={`relative ${playback === "paused" ? styles.paused : ""}`}>
        <PrintScene stage={step.id} method={method} preview={preview} />
        {playback !== "idle" && <div aria-hidden="true" className={styles.progress} onAnimationEnd={advanceTour} />}
      </div>
      <ol aria-label={preview ? "Preview steps" : "Order steps"} className="flex px-1 pt-3 sm:px-4 sm:pt-4">
        {steps.map(({ id, icon: Icon, label }, i) => {
          const done = i < index;
          const active = i === index;
          return (
            <li key={id} className="relative min-w-0 flex-1">
              {i > 0 && <span aria-hidden="true" className={`absolute -left-1/2 top-4 h-0.5 w-full sm:top-5 ${i <= index ? "bg-emerald-400" : "bg-slate-200"}`} />}
              <button type="button" aria-current={active ? "step" : undefined} aria-label={`Preview ${label}`}
                onClick={() => select(i)} className="group relative z-10 flex w-full flex-col items-center gap-1.5 rounded-lg pb-2 outline-indigo-600">
                <span className={`grid size-8 place-items-center rounded-full border-2 sm:size-10 group-hover:ring-4 group-hover:ring-indigo-100 ${active
                  ? "border-indigo-600 bg-indigo-600 text-white ring-4 ring-indigo-100"
                  : done ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-white text-slate-500"}`}>
                  {done ? <Check className="size-4 sm:size-5" /> : <Icon className="size-4 sm:size-5" />}
                </span>
                <span className={`text-[10px] font-bold sm:text-xs ${active ? "text-indigo-700" : "text-slate-600"}`}>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="mx-4 mt-1 flex flex-wrap items-start justify-between gap-x-2 gap-y-1 border-t border-slate-100 py-3 sm:mx-5 sm:py-4">
        <div aria-live="polite" aria-atomic="true" className="min-w-0 flex-1 basis-36">
          <p className="font-display text-base font-extrabold tracking-tight sm:text-lg">
            {preview && <span className="sr-only">Preview · </span>}
            {preview ? `Step ${index + 1} · ${step.label}` : reviewing ? "Awaiting shop review" : step.title}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 sm:text-sm">{preview ? step.tour : reviewing ? "Your UPI proof is with the shop. Please don’t pay again." : step.live}</p>
        </div>
        <button type="button" onClick={togglePlayback}
          className="inline-flex min-h-10 w-[100px] items-center justify-center gap-1.5 rounded-full bg-indigo-50 px-2 text-xs font-bold text-indigo-700 hover:bg-indigo-100 motion-reduce:hidden">
          {playback === "playing" ? <Pause className="size-3.5" fill="currentColor" /> : <Play className="size-3.5" fill="currentColor" />}
          {playback === "playing" ? "Pause tour" : playback === "paused" ? "Resume" : "Play tour"}
        </button>
      </div>
      {!preview && live && <p className="sr-only">Select any step to preview it. The preview won’t change your order.</p>}
    </section>
  );
}
