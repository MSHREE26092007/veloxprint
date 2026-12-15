/** Dynamic pricing engine — mirrors public.rate_settings in Supabase. */

export type ColorMode = "bw" | "color";
export type Sides = "single" | "double";
export type PaperType = "A4-75" | "A4-100" | "A3" | "glossy";
export type Orientation = "portrait" | "landscape" | "auto";
export type Binding = "loose" | "staple" | "spiral" | "soft" | "lamination";

export interface Rates {
  bwSingle: number;
  bwDouble: number;
  colorSingle: number;
  colorDouble: number;
  a3Multiplier: number;
  glossyPerPage: number;
  bindingSpiral: number;
  bindingSoft: number;
  laminationPerSheet: number;
  deliveryFee: number;
  gstPercent: number;
}

export const DEFAULT_RATES: Rates = {
  bwSingle: 2,
  bwDouble: 1.5,
  colorSingle: 10,
  colorDouble: 8,
  a3Multiplier: 2,
  glossyPerPage: 25,
  bindingSpiral: 30,
  bindingSoft: 50,
  laminationPerSheet: 20,
  deliveryFee: 25,
  gstPercent: 0,
};

export const PAPER_LABELS: Record<PaperType, string> = {
  "A4-75": "A4 · 75 GSM",
  "A4-100": "A4 · 100 GSM Bond",
  A3: "A3",
  glossy: "Glossy Photo",
};

export const BINDING_LABELS: Record<Binding, string> = {
  loose: "Loose Sheets",
  staple: "Corner Staple",
  spiral: "Spiral Binding",
  soft: "Soft Binding",
  lamination: "Lamination",
};

export function bindingFee(b: Binding, billablePages: number, copies: number, r: Rates = DEFAULT_RATES): number {
  switch (b) {
    case "spiral": return r.bindingSpiral * copies;
    case "soft": return r.bindingSoft * copies;
    case "lamination": return r.laminationPerSheet * billablePages * copies;
    default: return 0; // loose / staple free
  }
}

export function ratePerPage(color: ColorMode, sides: Sides, paper: PaperType, r: Rates = DEFAULT_RATES): number {
  if (paper === "glossy") return r.glossyPerPage;
  let base = color === "bw" ? (sides === "double" ? r.bwDouble : r.bwSingle)
                            : (sides === "double" ? r.colorDouble : r.colorSingle);
  if (paper === "A3") base *= r.a3Multiplier;
  if (paper === "A4-100") base += color === "bw" ? 1 : 2; // bond premium per page
  return base;
}

export interface ItemSpec {
  colorMode: ColorMode;
  sides: Sides;
  paperType: PaperType;
  binding: Binding;
  copies: number;
  billablePages: number;
}

/** Round each stored line once to integer paise before summing an order. */
function toPaise(amount: number): number {
  // Correct binary floating-point noise at half-paise boundaries.
  return Math.round((amount + Number.EPSILON * Math.max(1, Math.abs(amount))) * 100);
}

function itemAmounts(spec: ItemSpec, rates: Rates): { totalPaise: number; bindingPaise: number } {
  const pages = Math.max(0, spec.billablePages) * Math.max(1, spec.copies);
  const finishing = bindingFee(spec.binding, spec.billablePages, spec.copies, rates);
  const printing = pages * ratePerPage(spec.colorMode, spec.sides, spec.paperType, rates);
  return { totalPaise: toPaise(printing + finishing), bindingPaise: toPaise(finishing) };
}

export function itemTotal(spec: ItemSpec, rates: Rates = DEFAULT_RATES): number {
  return itemAmounts(spec, rates).totalPaise / 100;
}

export interface Bill {
  subtotal: number;
  bindingTotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
}

export function computeBill(items: ItemSpec[], fulfillment: "pickup" | "delivery", applyGst: boolean, rates: Rates = DEFAULT_RATES): Bill {
  const lines = items.map(item => itemAmounts(item, rates));
  const subtotalPaise = lines.reduce((sum, line) => sum + line.totalPaise, 0);
  const bindingPaise = lines.reduce((sum, line) => sum + line.bindingPaise, 0);
  const deliveryPaise = fulfillment === "delivery" && items.length ? toPaise(rates.deliveryFee) : 0;
  const gstPaise = applyGst ? toPaise(subtotalPaise / 100 * rates.gstPercent / 100) : 0;
  return {
    subtotal: subtotalPaise / 100,
    bindingTotal: bindingPaise / 100,
    deliveryFee: deliveryPaise / 100,
    gst: gstPaise / 100,
    total: (subtotalPaise + deliveryPaise + gstPaise) / 100,
  };
}

/** Parse a page selection; reject missing or out-of-range pages instead of silently truncating. */
export function parsePageRange(range: string, totalPages: number): number[] | null {
  if (!Number.isSafeInteger(totalPages) || totalPages < 1 || totalPages > 10_000) return null;
  if (typeof range !== "string" || range.length > 10_000) return null;
  const text = range.trim().toLowerCase();
  if (!text || text === "all") return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = new Set<number>();
  for (const part of text.split(",")) {
    const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) return null;
    const first = Number(match[1]), last = match[2] ? Number(match[2]) : first;
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last > totalPages || first > last) return null;
    for (let page = first; page <= last; page++) pages.add(page);
  }
  return pages.size ? [...pages].sort((a, b) => a - b) : null;
}

export const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Compact label preserves paise so checkout never rounds away a charge. */
export const inrShort = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });

/** Direct UPI instructions only; an app launch never confirms payment. */
export function upiIntent(amount: number | null, note: string, payee?: string, payeeName = "VeloxPrint"): string {
  if (!payee) return "";
  if (amount !== null) {
    const paise = Math.round(amount * 100);
    if (!Number.isFinite(amount) || !Number.isSafeInteger(paise) || paise <= 0
      || Math.abs(amount - paise / 100) > 0.000001) return "";
  }
  const params = new URLSearchParams({
    pa: payee,
    pn: payeeName,
    cu: "INR",
    tn: note,
  });
  // A standalone payment page has no bill. The payer enters the agreed amount.
  if (amount !== null) params.set("am", amount.toFixed(2));
  return `upi://pay?${params.toString()}`;
}

export function makeOrderNumber(): string {
  // No "#" in the stored value — it would truncate URLs. UI renders "#" as a prefix.
  return "VP-" + Math.floor(1000 + Math.random() * 9000);
}
export function makePin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

