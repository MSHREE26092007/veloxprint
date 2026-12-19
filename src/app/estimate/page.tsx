import type { Metadata } from "next";
import { Calculator } from "lucide-react";
import { PrintEstimate } from "./PrintEstimate";

export const metadata: Metadata = {
  title: "Print cost calculator | VeloxPrint",
  description: "Estimate pickup or delivery prices for a print job before uploading your document.",
};

export default function EstimatePage() {
  return (
    <div className="space-y-5">
      <header>
        <h1 className="flex items-center gap-2 font-display text-2xl font-extrabold tracking-tight">
          <Calculator aria-hidden="true" className="size-6 text-indigo-600" /> Print cost calculator
        </h1>
        <p className="mt-1 text-sm text-slate-600">Compare prices for one document. No upload or phone number needed.</p>
      </header>
      <PrintEstimate />
    </div>
  );
}
