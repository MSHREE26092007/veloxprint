import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, QrCode } from "lucide-react";
import PaymentPageClient from "./PaymentPageClient";

export const metadata: Metadata = {
  title: "UPI payment | VeloxPrint",
  description: "View the shop's UPI QR and payment details. The shop confirms direct payments after checking receipt.",
};

export default function PaymentPage() {
  return (
    <div className="mx-auto max-w-lg space-y-5">
      <header>
        <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-indigo-600"><QrCode className="size-4" /> Payments</p>
        <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight">Pay by UPI</h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">Already ordered? Open your pass to check the exact bill. Only send a direct payment after agreeing on the amount with the shop.</p>
      </header>
      <PaymentPageClient />
      <div className="grid gap-2 sm:grid-cols-2">
        <Link href="/track" className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-indigo-700 hover:bg-indigo-50">
          Track my order <ArrowRight className="size-4" />
        </Link>
        <Link href="/" className="inline-flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50">
          Create a print order <ArrowRight className="size-4" />
        </Link>
      </div>
    </div>
  );
}
