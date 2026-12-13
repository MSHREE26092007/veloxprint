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
    case "spiral": return r.bindingSpiral;
    case "soft": return r.bindingSoft;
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

export function itemTotal(spec: ItemSpec, r: Rates = DEFAULT_RATES): number {
  const pages = Math.max(0, spec.billablePages) * Math.max(1, spec.copies);
  return pages * ratePerPage(spec.colorMode, spec.sides, spec.paperType, r)
       + bindingFee(spec.binding, spec.billablePages, spec.copies, r);
}

export interface Bill {
  subtotal: number;
  bindingTotal: number;
  deliveryFee: number;
  gst: number;
  total: number;
}

export function computeBill(items: ItemSpec[], fulfillment: "pickup" | "delivery", applyGst: boolean, r: Rates = DEFAULT_RATES): Bill {
  const pagesSubtotal = items.reduce(
    (s, i) => s + i.billablePages * i.copies * ratePerPage(i.colorMode, i.sides, i.paperType, r), 0);
  const bindingTotal = items.reduce(
    (s, i) => s + bindingFee(i.binding, i.billablePages, i.copies, r), 0);
  const deliveryFee = fulfillment === "delivery" && items.length ? r.deliveryFee : 0;
  const subtotal = pagesSubtotal + bindingTotal;
  const gst = applyGst ? +(subtotal * r.gstPercent / 100).toFixed(2) : 0;
  return { subtotal, bindingTotal, deliveryFee, gst, total: +(subtotal + deliveryFee + gst).toFixed(2) };
}

/** Parse "1-5, 8, 12-15" against total pages â†’ sorted unique billable pages. */
export function parsePageRange(range: string, totalPages: number): number[] | null {
  const t = (range ?? "").trim().toLowerCase();
  if (!t || t === "all") return Array.from({ length: totalPages }, (_, i) => i + 1);
  const out = new Set<number>();
  for (const part of t.split(",")) {
    const p = part.trim();
    if (!p) continue;
    const m = p.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) return null;
    let a = parseInt(m[1], 10);
    let b = m[2] ? parseInt(m[2], 10) : a;
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a); b = Math.min(totalPages, b);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

export const inr = (n: number) =>
  "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whole-rupee label for buttons/chips, e.g. "₹56". */
export const inrShort = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/** UPI deep-link intent. `payee` comes from NEXT_PUBLIC_UPI_ID. */
export function upiIntent(amount: number, note: string, payee?: string): string {
  const params = new URLSearchParams({
    pa: payee || "print@upi",
    pn: "VeloxPrint",
    am: amount.toFixed(2),
    cu: "INR",
    tn: note,
  });
  return `upi://pay?${params.toString()}`;
}

export function makeOrderNumber(): string {
  // No "#" in the stored value — it would truncate URLs. UI renders "#" as a prefix.
  return "VP-" + Math.floor(1000 + Math.random() * 9000);
}
export function makePin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}
