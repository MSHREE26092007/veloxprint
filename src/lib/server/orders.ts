import "server-only";
import db, { UPLOADS_DIR } from "./db";
import fs from "fs";
import path from "path";
import type { Order as OrderData, OrderItem as OrderItemData } from "@/types/print";
import { DEFAULT_RATES, computeBill, itemTotal, type Rates } from "@/lib/pricing";
import { randomUUID } from "crypto";

/* ── row → api shape ──────────────────────────────────────────────────────── */
type OrderRow = {
  id: string; order_number: string; pickup_pin: string; customer_name: string; customer_phone: string;
  hub_id: string | null; fulfillment_type: "pickup" | "delivery"; delivery_address: string | null;
  total_amount: number; payment_status: "pending" | "paid"; payment_ref: string | null;
  order_status: OrderData["orderStatus"]; created_at: string; hub_name?: string;
};
type ItemRow = {
  id: string; order_id: string; file_name: string; file_storage_path: string | null; detected_pages: number;
  page_range: string; billable_pages: number; color_mode: OrderItemData["colorMode"]; sides: OrderItemData["sides"];
  paper_type: OrderItemData["paperType"]; orientation: OrderItemData["orientation"]; binding: OrderItemData["binding"];
  copies: number; item_total: number; is_file_purged: number;
};

function shape(o: OrderRow, items: ItemRow[]): OrderData {
  return {
    id: o.id, orderNumber: o.order_number, pickupPin: o.pickup_pin, customerName: o.customer_name,
    customerPhone: o.customer_phone, hubId: o.hub_id, hubName: o.hub_name ?? undefined,
    fulfillmentType: o.fulfillment_type, deliveryAddress: o.delivery_address,
    totalAmount: o.total_amount, paymentStatus: o.payment_status, paymentRef: o.payment_ref,
    orderStatus: o.order_status, createdAt: o.created_at,
    items: items.map(i => ({
      id: i.id, fileName: i.file_name, storagePath: i.file_storage_path, detectedPages: i.detected_pages,
      pageRange: i.page_range, billablePages: i.billable_pages, colorMode: i.color_mode, sides: i.sides,
      paperType: i.paper_type, orientation: i.orientation, binding: i.binding, copies: i.copies,
      itemTotal: i.item_total, isFilePurged: !!i.is_file_purged,
    })),
  };
}

const ORDER_SELECT = `SELECT o.*, h.name AS hub_name FROM orders o LEFT JOIN print_hubs h ON h.id=o.hub_id`;

export function listOrders(): OrderData[] {
  const orders = db.prepare(`${ORDER_SELECT} ORDER BY o.created_at DESC LIMIT 200`).all() as OrderRow[];
  const items = db.prepare("SELECT * FROM order_items ORDER BY created_at").all() as ItemRow[];
  return orders.map(o => shape(o, items.filter(i => i.order_id === o.id)));
}

/** OTP state for the secure handover endpoint. */
export function getOtpState(orderId: string) {
  const r = db.prepare("SELECT pickup_pin, payment_status, order_status, otp_attempts, otp_locked_until FROM orders WHERE id=?")
    .get(orderId) as { pickup_pin: string; payment_status: string; order_status: string; otp_attempts: number; otp_locked_until: string | null } | undefined;
  return r ?? null;
}

export function recordOtpFailure(orderId: string, attempts: number, lockedUntil: string | null) {
  db.prepare("UPDATE orders SET otp_attempts=?, otp_locked_until=?, updated_at=datetime('now') WHERE id=?")
    .run(attempts, lockedUntil, orderId);
}

export function recordOtpSuccess(orderId: string) {
  const now = new Date().toISOString();
  db.prepare("UPDATE orders SET otp_attempts=0, otp_locked_until=NULL, otp_verified_at=?, updated_at=datetime('now') WHERE id=?")
    .run(now, orderId);
}

/** Customer lookup by phone (digits already normalized by caller) — PINs stripped. */
export function listOrdersByPhone(phoneDigits: string): OrderData[] {
  const digits = (s: string) => {
    let d = s.replace(/\D/g, "");
    if (d.length >= 12 && d.startsWith("91")) d = d.slice(2);
    if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    return d;
  };
  return listOrders()
    .filter(o => digits(o.customerPhone) === phoneDigits)
    .map(o => ({ ...o, pickupPin: "" }));
}

export function getOrder(id: string): OrderData | null {
  const o = db.prepare(`${ORDER_SELECT} WHERE o.id=?`).get(id) as OrderRow | undefined;
  if (!o) return null;
  const items = db.prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY created_at").all(id) as ItemRow[];
  return shape(o, items);
}

export function getOrderByNumber(orderNumber: string): OrderData | null {
  const o = db.prepare(`${ORDER_SELECT} WHERE o.order_number=?`).get(orderNumber) as OrderRow | undefined;
  if (!o) return null;
  const items = db.prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY created_at").all(o.id) as ItemRow[];
  return shape(o, items);
}

export function getRates(): Rates {
  const r = db.prepare("SELECT * FROM rate_settings WHERE id=1").get() as Record<string, number> | undefined;
  if (!r) return DEFAULT_RATES;
  return {
    bwSingle: r.bw_single, bwDouble: r.bw_double, colorSingle: r.color_single, colorDouble: r.color_double,
    a3Multiplier: r.a3_multiplier, glossyPerPage: r.glossy_per_page, bindingSpiral: r.binding_spiral,
    bindingSoft: r.binding_soft, laminationPerSheet: r.lamination_per_sheet, deliveryFee: r.delivery_fee,
    gstPercent: r.gst_percent,
  };
}

export function saveRates(r: Rates) {
  db.prepare(`UPDATE rate_settings SET bw_single=?,bw_double=?,color_single=?,color_double=?,a3_multiplier=?,
    glossy_per_page=?,binding_spiral=?,binding_soft=?,lamination_per_sheet=?,delivery_fee=?,gst_percent=? WHERE id=1`)
    .run(r.bwSingle, r.bwDouble, r.colorSingle, r.colorDouble, r.a3Multiplier, r.glossyPerPage,
      r.bindingSpiral, r.bindingSoft, r.laminationPerSheet, r.deliveryFee, r.gstPercent);
}

/** Purge = delete files from disk + mark purged. Privacy guarantee enforced server-side. */
export function purgeOrderFiles(orderId: string) {
  const items = db.prepare("SELECT id,file_storage_path FROM order_items WHERE order_id=? AND is_file_purged=0").all(orderId) as { id: string; file_storage_path: string | null }[];
  for (const it of items) {
    if (it.file_storage_path) {
      try { fs.unlinkSync(path.join(UPLOADS_DIR, it.file_storage_path)); } catch {}
    }
  }
  db.prepare("UPDATE order_items SET is_file_purged=1, file_storage_path=NULL WHERE order_id=?").run(orderId);
}

/** Auto-purge collected orders older than 15 minutes (called on admin reads). */
export function purgeExpired() {
  const rows = db.prepare(`SELECT id FROM orders WHERE order_status='collected'
    AND datetime(updated_at) < datetime('now','-15 minutes')`).all() as { id: string }[];
  rows.forEach(r => purgeOrderFiles(r.id));
}

export interface CreateOrderInput {
  orderNumber: string; pickupPin: string; customerName: string; customerPhone: string;
  hubId: string | null; fulfillmentType: "pickup" | "delivery"; deliveryAddress: string | null;
  items: Omit<OrderItemData, "storagePath" | "isFilePurged">[];
  /** Files already read into memory by the route handler. */
  files: { itemId: string; name: string; bytes: Buffer }[];
}

export function createOrder(input: CreateOrderInput): OrderData {
  const rates = getRates();
  // RECOMPUTE total on the server — never trust client money math.
  const specs = input.items.map(i => ({
    colorMode: i.colorMode, sides: i.sides, paperType: i.paperType, binding: i.binding,
    copies: i.copies, billablePages: i.billablePages,
  }));
  const bill = computeBill(specs, input.fulfillmentType, false, rates);

  const orderId = randomUUID();
  const savedPaths = new Map<string, string>();
  for (const { itemId, name, bytes } of input.files) {
    const safe = name.replace(/[^\w.\-]+/g, "_");
    const rel = `${orderId}/${itemId}-${safe}`;
    const dir = path.join(UPLOADS_DIR, orderId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, rel), bytes);
    savedPaths.set(itemId, rel);
  }

  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO orders (id,order_number,pickup_pin,customer_name,customer_phone,hub_id,
      fulfillment_type,delivery_address,total_amount,payment_status,order_status)
      VALUES (?,?,?,?,?,?,?,?,?,'pending','queued')`)
      .run(orderId, input.orderNumber, input.pickupPin, input.customerName, input.customerPhone,
        input.hubId, input.fulfillmentType, input.deliveryAddress, bill.total);
    const ins = db.prepare(`INSERT INTO order_items (id,order_id,file_name,file_storage_path,detected_pages,
      page_range,billable_pages,color_mode,sides,paper_type,orientation,binding,copies,item_total,is_file_purged)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`);
    input.items.forEach((i, idx) => ins.run(i.id, orderId, i.fileName, savedPaths.get(i.id) ?? null,
      i.detectedPages, i.pageRange, i.billablePages, i.colorMode, i.sides, i.paperType, i.orientation,
      i.binding, i.copies, itemTotal(specs[idx], rates)));
  });
  tx();
  return getOrder(orderId)!;
}

export function setPayment(id: string, status: "paid" | "pending", ref?: string) {
  db.prepare("UPDATE orders SET payment_status=?, payment_ref=?, updated_at=datetime('now') WHERE id=?"
  ).run(status, ref ?? null, id);
}

export function setOrderStatus(id: string, status: OrderData["orderStatus"]) {
  db.prepare("UPDATE orders SET order_status=?, updated_at=datetime('now') WHERE id=?").run(status, id);
  if (status === "collected") purgeOrderFiles(id);
}

export function filePathOnDisk(rel: string): string | null {
  const full = path.join(UPLOADS_DIR, rel);
  const resolved = path.resolve(full);
  if (!resolved.startsWith(path.resolve(UPLOADS_DIR))) return null; // path traversal guard
  return fs.existsSync(resolved) ? resolved : null;
}
