"use client";

import Link from "next/link";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronDown, HelpCircle, MessageCircle, Lock, Truck, IndianRupee } from "lucide-react";
import { JourneyDemo } from "@/components/journey/OrderJourney";
import { shopWhatsappUrl } from "@/lib/customer";

const FAQS = [
  {
    q: "How fast is printing?",
    a: "Most orders are ready in about 10 minutes after payment. Bigger files or busy hubs can take a little longer — your pickup pass updates live.",
  },
  {
    q: "Can I get an alert when my prints are ready?",
    a: "Open your pass and turn on Chime when ready. You’ll hear a test tone. Keep this tab open and sound on. Sleeping devices and background tabs may delay or block sound. The pass always shows the latest status it received.",
  },
  {
    q: "How do I download a receipt?",
    a: "Once payment is confirmed, open your order pass and select Download receipt (PDF). The receipt stays available after handover. It leaves out your PIN, address, phone number and document names. Ask the print shop for a tax invoice.",
  },
  {
    q: "Which files can I upload?",
    a: "PDF, PNG and JPG, up to 4 MB combined per order and 20 files. Export Word documents as PDF first. Password-protected or unreadable files must be exported again before uploading.",
  },
  {
    q: "How do I pay?",
    a: "Open Payment options on your order pass. Online payment is available when the shop has enabled it. You can also arrange payment at the counter; staff confirm the amount they receive before printing starts.",
  },
  {
    q: "Do my files stay private?",
    a: "Only authorized shop staff can open uploaded files. Files are deleted after handover; your pass shows whether cleanup is complete. Order details are retained for your receipt and shop records.",
  },
  {
    q: "I lost my pickup PIN / closed the app. What now?",
    a: "Open Track my order for passes saved on this device. On another device, use your order number, phone number and four-digit PIN. If you lost the PIN, contact your print hub with your order number and payment receipt.",
  },
  {
    q: "Can I get delivery instead of pickup?",
    a: "Choose Delivery and a print hub at checkout. The current delivery fee appears in your bill. Add a complete address and landmark, and contact the hub to confirm your address is within their delivery area.",
  },
  {
    q: "I paid but my pass still says unpaid. What should I do?",
    a: "For online checkout, open Payment options and select Check payment status. For a direct UPI transfer, open Payment options on your private order pass and select “Paid by UPI? Send proof”. Enter your transaction ID or UTR and upload a PNG or JPEG screenshot up to 4 MB. While it says “Awaiting shop review”, staff will check the shop’s bank records. Don’t pay again. You can replace a mistake before confirmation. For a duplicate payment or refund request, contact the shop with your order number and payment reference. Keep your PIN private.",
  },
  {
    q: "I made a mistake in my order. Can I fix it?",
    a: "Review your page range, copies, paper and finishing before placing the order. If you spot a mistake afterwards, contact the print hub with your order number immediately so staff can help before printing starts.",
  },
];

export default function HelpPage() {
  const shopLink = shopWhatsappUrl("Hi VeloxPrint, I have a question.");
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div className="space-y-4 max-w-xl mx-auto min-w-0">
      <header>
        <h1 className="font-display text-2xl font-extrabold tracking-tight inline-flex items-center gap-2">
          <HelpCircle className="size-6 text-[#4F46E5]" /> Help &amp; FAQ
        </h1>
        <p className="text-sm text-slate-500 mt-1">Quick answers about ordering, payment and collection.</p>
        <Link href="/estimate" className="mt-2 inline-block text-sm font-semibold text-indigo-700 underline underline-offset-4">Estimate print cost before uploading</Link>
      </header>

      <div className="grid grid-cols-3 gap-2">
        {[
          { icon: Lock, label: "Private document storage" },
          { icon: Truck, label: "Pickup or delivery" },
          { icon: IndianRupee, label: "Online or counter payment" },
        ].map(({ icon: Icon, label }) => (
          <div key={label} className="rounded-2xl bg-white border border-[#E2E8F0] p-3 text-center">
            <Icon className="size-5 mx-auto text-[#4F46E5]" />
            <p className="text-[11px] font-bold mt-1.5 leading-tight">{label}</p>
          </div>
        ))}
      </div>

      <JourneyDemo />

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

      <section id="privacy" className="scroll-mt-32 space-y-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm leading-relaxed text-slate-600">
        <h2 className="font-display text-lg font-bold text-slate-900">Your files and personal data</h2>
        <p>Files stay on your device until you place an order. The shop receives the documents, print settings, name, phone and any delivery address to prepare and hand over the order. Sharing GPS coordinates for delivery is optional.</p>
        <p>After PIN handover, the app blocks new downloads and tries to delete the uploaded files. If deletion fails, your pass shows cleanup pending. Existing download links may work for up to a minute. Backup copies and files downloaded by staff are outside this cleanup.</p>
        <p>Only shop staff can view submitted UPI screenshots. Crop out your balance and other transfers before uploading. The app removes the screenshot on replacement or payment confirmation and retries failed deletions. Unreviewed screenshots stay with pending orders.</p>
        <p>Uncollected files can remain in storage. Order details and payment records stay available for receipts. Contact the shop with your order number for help with an abandoned order or a deletion request.</p>
        <p>This browser can save private passes, contact details, a preferred shop and a location used to find nearby shops. Anyone using the same browser may be able to open saved passes.</p>
        <Link href="/track" className="inline-block font-bold text-indigo-700 underline underline-offset-4">Manage saved passes and data</Link>
      </section>

      <div className="rounded-2xl bg-gradient-to-br from-[#4F46E5] to-violet-700 text-white p-5 text-center">
        <p className="font-display font-extrabold">Talk to a human</p>
        <p className="text-xs text-indigo-100 mt-1">{shopLink ? "Contact the shop on WhatsApp during opening hours." : "Visit your chosen print hub with your order number for help."}</p>
        {shopLink && <a href={shopLink} target="_blank" rel="noreferrer"
          className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-white text-[#4F46E5] px-4 py-2.5 text-sm font-bold">
          <MessageCircle className="size-4" /> Chat on WhatsApp
        </a>}
      </div>
    </div>
  );
}

