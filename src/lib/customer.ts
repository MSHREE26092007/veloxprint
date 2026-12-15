/** Customer helpers: WhatsApp links, phone normalization, order lookup keys. Pure + testable. */

/** Keep digits only; strip a leading India country code so lookups match however it was typed. */
export function normalizePhone(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length >= 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d;
}

/** Exact legacy storage formats used for indexed operator phone searches. */
export function phoneLookupVariants(raw: string): string[] {
  const phone = normalizePhone(raw);
  if (!/^\d{10}$/.test(phone)) return [];
  const variants = new Set<string>([raw.trim()]);
  const localForms = [phone, `${phone.slice(0, 5)} ${phone.slice(5)}`, `${phone.slice(0, 5)}-${phone.slice(5)}`];
  for (const local of localForms) {
    for (const prefix of ["", "0", "91", "+91", "91 ", "+91 ", "91-", "+91-"]) variants.add(prefix + local);
  }
  return [...variants];
}

/** wa.me number: digits, with 91 prefixed for 10-digit Indian numbers. Empty when invalid. */
export function whatsappNumber(raw?: string | null): string {
  const d = normalizePhone(raw ?? "");
  if (d.length === 10) return `91${d}`;
  if (d.length >= 11 && d.length <= 15) return d;
  return "";
}

/** Deep link that opens WhatsApp to `to` with a prefilled message. Empty `to` → share-to-any-picker link. */
export function whatsappUrl(to: string | null | undefined, text: string): string {
  const n = whatsappNumber(to ?? "");
  const q = `?text=${encodeURIComponent(text)}`;
  return n ? `https://wa.me/${n}${q}` : `https://wa.me/${q}`;
}

/** Shop's own WhatsApp (env NEXT_PUBLIC_SHOP_WHATSAPP). Blank → customers can't message the shop. */
export function shopWhatsappUrl(text: string): string {
  const number = whatsappNumber(process.env.NEXT_PUBLIC_SHOP_WHATSAPP);
  return number ? whatsappUrl(number, text) : "";
}

/** Order-summary message customers share if they want the shop to see it on WhatsApp. */
export function orderShareText(order: {
  orderNumber: string; pickupPin?: string; totalAmount: number; hubName?: string;
  deliveryAddress?: string | null; fulfillmentType?: string;
}): string {
  const where = order.fulfillmentType === "delivery"
    ? `delivery to ${order.deliveryAddress ?? "address shared at order"}`
    : `pickup at ${order.hubName ?? "hub"}`;
  const amt = `₹${order.totalAmount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return `VeloxPrint order ${order.orderNumber} (${amt}) — ${where}. Please confirm it's printing.`;
}

/** Accept current eight-digit numbers and the original four-digit order numbers. */
export function normalizeOrderNumber(raw: string): string {
  const s = (raw ?? "").trim().toUpperCase().replace(/^#\s*/, "");
  if (/^(?:VP|VLX)-[A-Z0-9-]{4,32}$/.test(s)) return s;
  if (/^(?:\d{4}|\d{8})$/.test(s)) return `VP-${s}`;
  return s;
}

