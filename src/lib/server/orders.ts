import "server-only";
import db, { UPLOADS_DIR } from "./db";
import fs from "node:fs";
import path from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { Order, OrderItem } from "@/types/print";
import { computeBill, itemTotal, type Rates } from "@/lib/pricing";
import { normalizePhone, phoneLookupVariants } from "@/lib/customer";
import { judgeOtp, nextLock, type OtpVerdict } from "@/lib/otp";
import { allowsPrivateTest, isSampleHub } from "@/lib/hubs";
import { ApiError, verifyReviewedTotal } from "./http";

interface OrderRow {
  id: string; order_number: string; pickup_pin: string; customer_name: string; customer_phone: string;
  hub_id: string | null; fulfillment_type: Order["fulfillmentType"]; delivery_address: string | null;
  total_amount: number; payment_status: Order["paymentStatus"]; payment_ref: string | null;
  order_status: Order["orderStatus"]; created_at: string; hub_name?: string;
  razorpay_order_id: string | null; payment_id: string | null; payment_method: Order["paymentMethod"];
  access_token_hash: string | null; access_attempts: number; access_locked_until: string | null;
  otp_attempts: number; otp_locked_until: string | null; otp_verified_at: string | null;
}
interface ItemRow {
  id: string; order_id: string; file_name: string; file_storage_path: string | null; detected_pages: number;
  page_range: string; billable_pages: number; color_mode: OrderItem["colorMode"]; sides: OrderItem["sides"];
  paper_type: OrderItem["paperType"]; orientation: OrderItem["orientation"]; binding: OrderItem["binding"];
  copies: number; item_total: number; is_file_purged: number;
}

function shape(o: OrderRow, items: ItemRow[]): Order {
  return {
    id: o.id, orderNumber: o.order_number, pickupPin: o.pickup_pin, customerName: o.customer_name,
    customerPhone: o.customer_phone, hubId: o.hub_id, hubName: o.hub_name,
    fulfillmentType: o.fulfillment_type, deliveryAddress: o.delivery_address,
    totalAmount: o.total_amount, paymentStatus: o.payment_status, paymentRef: o.payment_ref,
    razorpayOrderId: o.razorpay_order_id, paymentId: o.payment_id, paymentMethod: o.payment_method,
    orderStatus: o.order_status, createdAt: o.created_at.includes("T") ? o.created_at : o.created_at.replace(" ", "T") + "Z",
    items: items.map(i => ({
      id: i.id, orderId: i.order_id, fileName: i.file_name, storagePath: i.file_storage_path,
      detectedPages: i.detected_pages, pageRange: i.page_range, billablePages: i.billable_pages,
      colorMode: i.color_mode, sides: i.sides, paperType: i.paper_type, orientation: i.orientation,
      binding: i.binding, copies: i.copies, itemTotal: i.item_total, isFilePurged: !!i.is_file_purged,
    })),
  };
}

const ORDER_SELECT = "SELECT o.*, h.name AS hub_name FROM orders o LEFT JOIN print_hubs h ON h.id=o.hub_id";
function row(id: string) { return db.prepare("SELECT * FROM orders WHERE id=?").get(id) as OrderRow | undefined; }
function requiredRow(id: string) { const r = row(id); if (!r) throw new ApiError("Order not found", 404); return r; }
function itemsFor(id: string) { return db.prepare("SELECT * FROM order_items WHERE order_id=? ORDER BY created_at,rowid").all(id) as ItemRow[]; }

export function listOrders(): Order[] {
  return (db.prepare(`${ORDER_SELECT} ORDER BY o.created_at DESC,o.rowid DESC LIMIT 200`).all() as OrderRow[]).map(o => shape(o, itemsFor(o.id)));
}
export function getOrder(id: string): Order | null {
  const o = db.prepare(`${ORDER_SELECT} WHERE o.id=?`).get(id) as OrderRow | undefined;
  return o ? shape(o, itemsFor(o.id)) : null;
}
export function getOrderByNumber(number: string): Order | null {
  const o = db.prepare(`${ORDER_SELECT} WHERE o.order_number=?`).get(number) as OrderRow | undefined;
  return o ? shape(o, itemsFor(o.id)) : null;
}
export function listOrdersByPhone(phone: string): Order[] {
  const variants = phoneLookupVariants(phone);
  if (!variants.length) return [];
  const rows = db.prepare(`${ORDER_SELECT} WHERE o.customer_phone IN (${variants.map(() => "?").join(",")})
    ORDER BY o.created_at DESC,o.rowid DESC LIMIT 200`).all(...variants) as OrderRow[];
  return rows.map(o => ({ ...shape(o, itemsFor(o.id)), pickupPin: "" }));
}
export function getOrderAccessHash(id: string): string | null { return row(id)?.access_token_hash ?? null; }

function same(a: string, b: string) {
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A phone number alone cannot reveal an order. Recovery rotates the secret capability. */
export function recoverOrderAccess(number: string, phone: string, pin: string, hash: string): Order | null {
  const id = db.transaction(() => {
    const r = db.prepare("SELECT * FROM orders WHERE order_number=?").get(number) as OrderRow | undefined;
    if (!r) return null;
    const now = Date.now();
    if (r.access_locked_until && new Date(r.access_locked_until).getTime() > now) return null;
    const attempts = r.access_locked_until ? 0 : r.access_attempts;
    if (!same(normalizePhone(r.customer_phone), normalizePhone(phone)) || !same(r.pickup_pin, pin)) {
      const failures = attempts + 1;
      db.prepare("UPDATE orders SET access_attempts=?,access_locked_until=? WHERE id=?")
        .run(failures, failures >= 5 ? new Date(now + 15 * 60_000).toISOString() : null, r.id);
      return null;
    }
    db.prepare("UPDATE orders SET access_token_hash=?,access_attempts=0,access_locked_until=NULL WHERE id=?").run(hash, r.id);
    return r.id;
  }).immediate();
  return id ? getOrder(id) : null;
}

export function getRates(): Rates {
  const r = db.prepare("SELECT * FROM rate_settings WHERE id=1").get() as Record<string, number> | undefined;
  if (!r) throw new Error("Rate card is missing");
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

export interface CreateOrderInput {
  operatorTest?: boolean;
  orderNumber: string; pickupPin: string; accessTokenHash: string;
  customerName: string; customerPhone: string; hubId: string | null;
  fulfillmentType: Order["fulfillmentType"]; deliveryAddress: string | null;
  expectedTotalPaise?: number;
  items: Omit<OrderItem, "orderId" | "storagePath" | "isFilePurged">[];
  files: { itemId: string; name: string; bytes: Buffer }[];
}

export function createOrder(input: CreateOrderInput, orderId: string = randomUUID()): Order {
  const savedPaths = new Map<string, string>();
  const dir = path.join(UPLOADS_DIR, orderId);
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const file of input.files) {
      const name = file.name.replace(/[^\w.\-]+/g, "_").slice(-160);
      const rel = `${orderId}/${file.itemId}-${name}`;
      const fd = fs.openSync(path.join(UPLOADS_DIR, rel), "wx", 0o600);
      savedPaths.set(file.itemId, rel);
      try { fs.writeFileSync(fd, file.bytes); } finally { fs.closeSync(fd); }
    }
    db.transaction(() => {
      const hub = db.prepare("SELECT name,is_active,store_status FROM print_hubs WHERE id=?").get(input.hubId) as { name: string; is_active: number; store_status: string } | undefined;
      if (!hub || (input.operatorTest ? !allowsPrivateTest(hub) :
        !hub.is_active || hub.store_status === "closed" || (process.env.NODE_ENV === "production" && isSampleHub(hub))))
        throw new ApiError("Select an available print hub", 409);
      const rates = getRates();
      const bill = computeBill(input.items, input.fulfillmentType, rates.gstPercent > 0, rates);
      if (!Number.isFinite(bill.total) || bill.total < 0 || bill.total > 9_999_999) {
        throw new ApiError("The order total is outside the supported range. Split this order or contact the shop.");
      }
      verifyReviewedTotal(bill.total, input.expectedTotalPaise);
      db.prepare(`INSERT INTO orders (id,order_number,pickup_pin,access_token_hash,customer_name,customer_phone,hub_id,
        fulfillment_type,delivery_address,total_amount,payment_status,order_status)
        VALUES (?,?,?,?,?,?,?,?,?,?,'pending','queued')`)
        .run(orderId, input.orderNumber, input.pickupPin, input.accessTokenHash, input.customerName, input.customerPhone,
          input.hubId, input.fulfillmentType, input.deliveryAddress, input.operatorTest ? 0 : bill.total);
      if (input.operatorTest) {
        db.prepare("UPDATE orders SET payment_status='paid',payment_ref=? WHERE id=?")
          .run("TEST ONLY - zero value, no payment taken", orderId);
      }
      const insert = db.prepare(`INSERT INTO order_items (id,order_id,file_name,file_storage_path,detected_pages,
        page_range,billable_pages,color_mode,sides,paper_type,orientation,binding,copies,item_total,is_file_purged)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)`);
      for (const item of input.items) {
        const stored = savedPaths.get(item.id);
        if (!stored) throw new Error("A document upload is missing");
        insert.run(item.id, orderId, item.fileName, stored, item.detectedPages, item.pageRange, item.billablePages,
          item.colorMode, item.sides, item.paperType, item.orientation, item.binding, item.copies, input.operatorTest ? 0 : itemTotal(item, rates));
      }
    }).immediate();
  } catch (error) {
    // Concurrent attempts share an order directory but have unique server-generated filenames.
    // Remove only the files written by this transaction.
    for (const rel of savedPaths.values()) fs.rmSync(path.join(UPLOADS_DIR, rel), { force: true });
    try { fs.rmdirSync(dir); } catch { /* A successful attempt may own the directory. */ }
    throw error;
  }
  return getOrder(orderId)!;
}

export interface PaymentConfirmation {
  expectedRef?: string | null;
  providerOrderId?: string;
  paymentId: string;
  method: "razorpay" | "manual";
  eventId?: string;
}

export function attachPaymentOrder(id: string, providerOrderId: string): Order {
  db.transaction(() => {
    const o = requiredRow(id);
    if (!o.razorpay_order_id && o.payment_status !== "paid") {
      if (db.prepare("SELECT 1 FROM orders WHERE razorpay_order_id=? AND id<>?").get(providerOrderId, id)) {
        throw new ApiError("This payment order is already linked to another order. Refresh the order or contact the shop.", 409);
      }
      db.prepare("UPDATE orders SET razorpay_order_id=?,updated_at=datetime('now') WHERE id=? AND razorpay_order_id IS NULL")
        .run(providerOrderId, id);
    }
  }).immediate();
  return getOrder(id)!;
}
export function getOrderByPaymentOrder(providerOrderId: string): Order | null {
  const o = db.prepare("SELECT id FROM orders WHERE razorpay_order_id=?").get(providerOrderId) as { id: string } | undefined;
  return o ? getOrder(o.id) : null;
}
export function confirmPayment(id: string, input: PaymentConfirmation): Order {
  db.transaction(() => {
    const o = requiredRow(id);
    if (input.method === "razorpay" && (!input.providerOrderId || o.razorpay_order_id !== input.providerOrderId)) {
      throw new ApiError("Payment belongs to a different order", 409);
    }
    if (o.payment_status === "paid" && (o.payment_id !== input.paymentId || o.payment_method !== input.method)) {
      throw new ApiError("This order already has a different confirmed payment", 409);
    }
    if (input.method === "manual" && input.paymentId.startsWith("UPI:") && o.razorpay_order_id)
      throw new ApiError("This order has an online checkout. Check the payment status.", 409);
    if (input.expectedRef !== undefined && (o.payment_status === "pending" || input.expectedRef) && o.payment_ref !== input.expectedRef) {
      throw new ApiError("Payment details changed. Reopen the order and review the latest proof.", 409);
    }
    if (db.prepare("SELECT 1 FROM orders WHERE payment_id=? AND id<>?").get(input.paymentId, id)) {
      throw new ApiError("This payment is already recorded for another order. Check the payment reference or contact the shop.", 409);
    }
    if (input.eventId) {
      const event = db.prepare("SELECT order_id,payment_id FROM payment_events WHERE event_id=?").get(input.eventId) as { order_id: string; payment_id: string } | undefined;
      if (event && (event.order_id !== id || event.payment_id !== input.paymentId)) throw new ApiError("Payment event was already used", 409);
      db.prepare("INSERT OR IGNORE INTO payment_events(event_id,order_id,payment_id) VALUES(?,?,?)").run(input.eventId, id, input.paymentId);
    }
    if (o.payment_status !== "paid") {
      db.prepare("UPDATE orders SET payment_status='paid',payment_ref=?,payment_id=?,payment_method=?,updated_at=datetime('now') WHERE id=?")
        .run(input.paymentId, input.paymentId, input.method, id);
    }
  }).immediate();
  return getOrder(id)!;
}

export function setOrderStatus(id: string, status: Order["orderStatus"]) {
  db.transaction(() => {
    const o = requiredRow(id);
    if (o.order_status === status) return;
    const next: Partial<Record<Order["orderStatus"], Order["orderStatus"]>> = { queued: "printing", printing: "ready", ready: "collected" };
    if (next[o.order_status] !== status) throw new ApiError("Orders must progress from queued to printing to ready to collected", 409);
    if (o.payment_status !== "paid") throw new ApiError("Payment must be confirmed first", 409);
    if (status === "collected" && !o.otp_verified_at) throw new ApiError("Verify the customer's handover code first", 409);
    db.prepare("UPDATE orders SET order_status=?,updated_at=datetime('now') WHERE id=?").run(status, id);
  }).immediate();
}
export function otpVerified(id: string) { return Boolean(row(id)?.otp_verified_at); }

/** Lock, attempt counter, verification and collection are one atomic transaction. */
export function verifyHandover(id: string, code: string): OtpVerdict {
  return db.transaction((): OtpVerdict => {
    const o = row(id);
    if (!o) return { ok: false, reason: "wrong_code", attemptsLeft: 0, message: "Order not found." };
    const expired = o.otp_locked_until && new Date(o.otp_locked_until).getTime() <= Date.now();
    const attempts = expired ? 0 : o.otp_attempts;
    const verdict = judgeOtp({ code, expected: o.pickup_pin, attempts, lockedUntil: expired ? null : o.otp_locked_until, orderStatus: o.order_status, paymentStatus: o.payment_status });
    if (!verdict.ok) {
      if (verdict.reason === "wrong_code") {
        db.prepare("UPDATE orders SET otp_attempts=?,otp_locked_until=? WHERE id=?").run(attempts + 1, nextLock(attempts + 1), id);
      }
      return verdict;
    }
    db.prepare("UPDATE orders SET otp_attempts=0,otp_locked_until=NULL,otp_verified_at=?,order_status='collected',updated_at=datetime('now') WHERE id=?")
      .run(new Date().toISOString(), id);
    return { ok: true };
  }).immediate();
}

/** Never report deletion before the file is actually removed. Missing files are already purged. */
export function purgeOrderFiles(id: string) {
  if (requiredRow(id).order_status !== "collected") throw new ApiError("Only collected orders can be purged", 409);
  db.prepare("UPDATE orders SET purge_attempted_at=? WHERE id=?").run(new Date().toISOString(), id);
  let failed = 0;
  for (const item of itemsFor(id).filter(i => !i.is_file_purged)) {
    try {
      if (item.file_storage_path) {
        const file = filePathOnDisk(item.file_storage_path);
        if (file) {
          try { fs.unlinkSync(file); }
          catch (error) { if (!isMissingFile(error)) throw error; }
        }
      }
      db.prepare("UPDATE order_items SET is_file_purged=1,file_storage_path=NULL WHERE id=?").run(item.id);
    } catch { failed++; }
  }
  const dir = path.join(UPLOADS_DIR, id);
  try {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch { /* An empty directory contains no documents and can be removed later. */ }
  if (failed) throw new Error("Some documents could not be removed. Retry cleanup.");
}
export function purgeExpired(): { purged: number; failed: number } {
  const ids = db.prepare(`SELECT o.id FROM orders o WHERE o.order_status='collected'
    AND EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.is_file_purged=0)
    ORDER BY o.purge_attempted_at ASC,o.created_at ASC,o.id ASC LIMIT 100`).all() as { id: string }[];
  let purged = 0, failed = 0;
  for (const { id } of ids) {
    try { purgeOrderFiles(id); purged++; }
    catch { failed++; console.error("Document cleanup still pending", { orderId: id }); }
  }
  return { purged, failed };
}
export function filePathOnDisk(rel: string): string | null {
  const root = path.resolve(UPLOADS_DIR) + path.sep;
  const resolved = path.resolve(UPLOADS_DIR, rel);
  if (!resolved.startsWith(root)) throw new Error("Invalid document path");
  try { fs.statSync(resolved); return resolved; }
  catch (error) { if (isMissingFile(error)) return null; throw error; }
}
function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
export function fileBytes(itemId: string): { name: string; bytes: Buffer } | null {
  const item = db.prepare("SELECT i.* FROM order_items i JOIN orders o ON o.id=i.order_id WHERE i.id=? AND o.order_status!='collected'").get(itemId) as ItemRow | undefined;
  if (!item?.file_storage_path || item.is_file_purged) return null;
  const file = filePathOnDisk(item.file_storage_path);
  // Customer uploads live on the runtime data disk and are never build assets.
  return file ? { name: item.file_name, bytes: fs.readFileSync(/* turbopackIgnore: true */ file) } : null;
}
export function consumeRateLimit(key: string, bucket: string, limit: number, windowMs: number) {
  return db.transaction(() => {
    const now = Date.now();
    // Retain at most the last two days; no raw IP address is stored.
    db.prepare("DELETE FROM request_limits WHERE window_start < ?").run(now - 2 * 86_400_000);
    const old = db.prepare("SELECT window_start,hits FROM request_limits WHERE key=? AND bucket=?").get(key, bucket) as { window_start: number; hits: number } | undefined;
    const start = old && now - old.window_start < windowMs ? old.window_start : now;
    const count = old && start === old.window_start ? old.hits + 1 : 1;
    db.prepare("INSERT INTO request_limits(key,bucket,window_start,hits) VALUES(?,?,?,?) ON CONFLICT(key,bucket) DO UPDATE SET window_start=excluded.window_start,hits=excluded.hits")
      .run(key, bucket, start, count);
    return { allowed: count <= limit, retryAfter: count <= limit ? 0 : Math.max(1, Math.ceil((start + windowMs - now) / 1000)) };
  }).immediate();
}
