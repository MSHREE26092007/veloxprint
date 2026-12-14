"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, HelpCircle, MessageCircle, Lock, Truck, IndianRupee } from "lucide-react";
import { shopWhatsappUrl } from "@/lib/customer";
import { DEFAULT_RATES, inr } from "@/lib/pricing";

const FAQS = [
  {
    q: "How fast is printing?",
    a: "Most orders are ready in about 10 minutes after payment. Bigger files or busy hubs can take a little longer — your pickup pass updates live.",
  },
  {
    q: "Which files can I upload?",
    a: "PDF, DOCX, PNG and JPG, up to 50 MB each (20 files per order). Page counts are detected automatically for PDFs and images.",
  },
  {
    q: "How do I pay?",
    a: "UPI — scan the QR or tap “Open UPI app” at checkout. The shop counter also accepts cash confirmation for pickup orders.",
  },
  {
    q: "Do my files stay private?",
    a: "Yes. Files are stored encrypted in a private bucket and permanently deleted the moment your order is collected — and automatically 15 minutes after. Nothing is kept.",
  },
  {
    q: "I lost my pickup PIN / closed the app. What now?",
    a: "Open Track my order: search by your phone number or order number (VP-####) to get your pass back on any device.",
  },
  {
    q: "Can I get delivery instead of pickup?",
    a: `Hyperlocal delivery is available for a flat ${inr(DEFAULT_RATES.deliveryFee)} fee. Add your hostel/block and a landmark at checkout — the rider brings it to you.`,
  },
  {
    q: "I made a mistake in my order. Can I fix it?",
    a: "If it hasn't started printing yet, message us on WhatsApp with your order number and we'll adjust it. Once printing starts, paper is already cut — so double-check your page range and copies before paying.",
  },
];

export default function HelpPage() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div className="space-y-4 max-w-xl mx-auto min-w-0">
      <header>
        <h1 className="font-display text-2xl font-extrabold tracking-tight inline-flex items-center gap-2">
          <HelpCircle className="size-6 text-[#4F46E5]" /> Help &amp; FAQ
        </h1>
        <p className="text-sm text-slate-500 mt-1">Quick answers. Still stuck? WhatsApp us below.</p>
      </header>

      <div className="grid grid-cols-3 gap-2">
        {[
          { icon: Lock, label: "Auto-deleted in 15 min" },
          { icon: Truck, label: "Pickup or delivery" },
          { icon: IndianRupee, label: "Pay via UPI" },
        ].map(({ icon: Icon, label }) => (
          <div key={label} className="rounded-2xl bg-white border border-[#E2E8F0] p-3 text-center">
            <Icon className="size-5 mx-auto text-[#4F46E5]" />
            <p className="text-[11px] font-bold mt-1.5 leading-tight">{label}</p>
          </div>
        ))}
      </div>

      <div className="space-y-2">
        {FAQS.map((f, i) => {
          const isOpen = open === i;
          return (
            <div key={f.q} className="rounded-2xl bg-white border border-[#E2E8F0] overflow-hidden">
              <button type="button" onClick={() => setOpen(isOpen ? null : i)} aria-expanded={isOpen}
                className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left">
                <span className="font-bold text-sm">{f.q}</span>
                <ChevronDown className={`size-4 shrink-0 text-slate-400 transition ${isOpen ? "rotate-180" : ""}`} />
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
                    <p className="px-4 pb-4 text-sm text-slate-600 leading-relaxed">{f.a}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>

      <div className="rounded-2xl bg-gradient-to-br from-[#4F46E5] to-violet-700 text-white p-5 text-center">
        <p className="font-display font-extrabold">Talk to a human</p>
        <p className="text-xs text-indigo-100 mt-1">Fastest answers on WhatsApp — usually within minutes during shop hours.</p>
        <a href={shopWhatsappUrl("Hi VeloxPrint, I have a question.")} target="_blank" rel="noreferrer"
          className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-white text-[#4F46E5] px-4 py-2.5 text-sm font-bold">
          <MessageCircle className="size-4" /> Chat on WhatsApp
        </a>
      </div>
    </div>
  );
}
