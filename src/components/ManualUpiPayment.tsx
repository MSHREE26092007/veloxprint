"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import QRCode from "qrcode";
import { Check, Copy, ExternalLink, IndianRupee, Loader2 } from "lucide-react";
import { inr, upiIntent } from "@/lib/pricing";

interface Props {
  upiId: string;
  payeeName: string;
  qrImage: string | null;
  amount?: number;
  orderNumber?: string;
}

/** Instructions for a transfer. This component never changes an order or payment. */
export function ManualUpiPayment({ upiId, payeeName, qrImage, amount, orderNumber }: Props) {
  const note = orderNumber ? `VeloxPrint ${orderNumber}` : "VeloxPrint payment";
  const link = upiIntent(amount ?? null, note, upiId, payeeName);
  const [generated, setGenerated] = useState<{ link: string; image: string | null } | null>(null);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (qrImage || !link) return;
    let active = true;
    QRCode.toDataURL(link, { width: 360, margin: 2, color: { dark: "#0F172A" } })
      .then(image => { if (active) setGenerated({ link, image }); })
      .catch(() => { if (active) setGenerated({ link, image: null }); });
    return () => { active = false; };
  }, [link, qrImage]);

  const image = qrImage || (generated?.link === link ? generated.image : null);
  const qrFailed = !!image && failedImage === image || !qrImage && generated?.link === link && !generated.image;

  async function copyUpiId() {
    try { await navigator.clipboard.writeText(upiId); setCopyState("copied"); }
    catch { setCopyState("failed"); }
  }

  if (!link) return (
    <p className="mt-4 rounded-2xl bg-slate-50 p-3 text-sm text-slate-600">
      {amount === 0 ? "No UPI transfer is needed for a zero-total order. Ask the shop to confirm your order."
        : "Check the amount on your order or ask the shop before making a transfer."}
    </p>
  );

  return (
    <section className="mt-4 space-y-3 text-center" aria-label="Direct UPI payment">
      <div className="rounded-2xl border border-indigo-100 bg-indigo-50/60 p-3">
        <p className="text-[11px] font-bold uppercase tracking-widest text-indigo-500">Payee</p>
        <p className="mt-1 text-lg font-extrabold text-slate-900">{payeeName}</p>
        <p className="mt-1 break-all font-mono text-sm font-semibold text-slate-700">{upiId}</p>
        <button type="button" onClick={copyUpiId} aria-label="Copy UPI ID"
          className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-bold text-indigo-700 ring-1 ring-indigo-100 hover:bg-indigo-100">
          {copyState === "copied" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          <span aria-live="polite">{copyState === "copied" ? "Copied!" : "Copy UPI ID"}</span>
        </button>
      </div>

      {amount === undefined ? (
        <p className="text-sm text-slate-600">Confirm the amount with the shop before paying. Your UPI app will ask you to enter it.</p>
      ) : (
        <p className="text-sm text-slate-600">Pay exactly <strong className="font-mono text-slate-900">{inr(amount)}</strong>
          {orderNumber && <> for <strong>{orderNumber}</strong></>}. Check the recipient and amount in your UPI app.</p>
      )}

      <a href={link} className="w-full rounded-2xl bg-[#4F46E5] py-3 font-bold text-white hover:bg-[#4338CA] inline-flex items-center justify-center gap-2">
        <IndianRupee className="size-5" /> Open UPI app
      </a>
      <p className="text-xs text-slate-500">On a computer, scan the QR below using your phone.</p>

      <div className="mx-auto max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white p-2">
        {qrFailed ? <p className="p-6 text-sm text-slate-600">The QR image could not load. Use the UPI ID or Open UPI app above.</p>
          : image ? <Image src={image} width={qrImage ? 1080 : 360} height={qrImage ? 1766 : 360}
            unoptimized alt={`UPI payment QR code for ${payeeName}`} className="h-auto w-full rounded-xl"
            onError={() => setFailedImage(image)} />
          : <div className="grid min-h-48 place-items-center"><Loader2 aria-label="Loading UPI QR code" className="size-6 animate-spin text-indigo-400" /></div>}
      </div>
      {qrImage && <p className="text-xs text-slate-500">
        {amount === undefined ? "Scan and enter the amount agreed with the shop." : <>After scanning, enter <strong>{inr(amount)}</strong>{orderNumber && <> and add <strong>{orderNumber}</strong> as the payment note</>}.</>}
        {" "}<a href={qrImage} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline">
          Open full-size QR <ExternalLink className="size-3" />
        </a>
      </p>}
      {copyState === "failed" && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">Copy is unavailable. Select and copy the UPI ID shown above.</p>}

      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-left text-xs leading-relaxed text-amber-900">
        <p className="font-bold">The shop confirms payment after checking receipt.</p>
        <p className="mt-1">{orderNumber ? "After paying, choose “Paid by UPI? Send proof” above to submit your transaction ID and screenshot."
          : "After paying, open your private order pass and choose Payment options to send your transaction ID and screenshot."}
          {" "}Scanning the QR or opening an app does not mark an order paid.</p>
      </div>
    </section>
  );
}
