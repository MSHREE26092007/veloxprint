"server-only";
/**
 * Dual-mode data layer.
 * - Supabase mode (NEXT_PUBLIC_SUPABASE_URL + ANON_KEY set): Postgres +
 *   `print-documents` Storage bucket + signed URLs. RLS applies.
 * - Local fallback: built-in SQLite + disk uploads (src/lib/server/orders.ts),
 *   so the app runs end-to-end before a Supabase project exists.
 * Route handlers call this file; the UI never knows which mode is active.
 */
import { createServiceSupabase, isSupabaseConfigured } from "@/lib/supabase/server";
import { computeBill, itemTotal, makeOrderNumber, makePin, DEFAULT_RATES, type Rates } from "@/lib/pricing";
import type { Order, OrderItem, PrintHub } from "@/types/print";
import { randomUUID } from "crypto";
import * as local from "./orders";
import { judgeOtp, nextLock, type OtpVerdict } from "@/lib/otp";

export const mode: "supabase" | "local" = isSupabaseConfigured ? "supabase" : "local";
export const BUCKET = "print-documents";

/* ── Supabase row shapes ──────────────────────────────────────────────────── */
type HubRow = { id: string; name: string; address: string; is_active: boolean; avg_wait_mins: number; store_status: PrintHub["store_status"]; latitude?: number | null; longitude?: number | null };
type OrderRow = {
  id: string; order_number: string; pickup_pin: string; customer_name: string; customer_phone: string;
  hub_id: string | null; fulfillment_type: Order["fulfillmentType"]; delivery_address: string | null;
  total_amount: number; payment_status: Order["paymentStatus"]; payment_ref: string | null;
  order_status: Order["orderStatus"]; created_at: string; print_hubs?: { name: string } | null;
};
type ItemRow = {
  id: string; order_id: string; file_name: string; file_storage_path: string | null; detected_pages: number;
  page_range: string; billable_pages: number; color_mode: OrderItem["colorMode"]; sides: OrderItem["sides"];
  paper_type: OrderItem["paperType"]; orientation: OrderItem["orientation"]; binding: OrderItem["binding"];
  copies: number; item_total: number; is_file_purged: boolean;
};

function shape(o: OrderRow, items: ItemRow[]): Order {
  return {
    id: o.id, orderNumber: o.order_number, pickupPin: o.pickup_pin, customerName: o.customer_name,
    customerPhone: o.customer_phone, hubId: o.hub_id, hubName: o.print_hubs?.name ?? undefined,
    fulfillmentType: o.fulfillment_type, deliveryAddress: o.delivery_address,
    totalAmount: Number(o.total_amount), paymentStatus: o.payment_status, paymentRef: o.payment_ref,
    orderStatus: o.order_status, createdAt: o.created_at,
    items: items.map(i => ({
      id: i.id, orderId: i.order_id, fileName: i.file_name, storagePath: i.file_storage_path,
      detectedPages: i.detected_pages, pageRange: i.page_range, billablePages: i.billable_pages,
      colorMode: i.color_mode, sides: i.sides, paperType: i.paper_type, orientation: i.orientation,
      binding: i.binding, copies: i.copies, itemTotal: Number(i.item_total), isFilePurged: !!i.is_file_purged,
    })),
  };
}

const ORDER_COLS = "*, print_hubs(name)";

/* ── hubs & rates ─────────────────────────────────────────────────────────── */
export async function listHubs(): Promise<PrintHub[]> {
  if (mode === "local") {
    const db = (await import("./db")).default;
    const rows = db.prepare("SELECT * FROM print_hubs WHERE is_active=1 ORDER BY name").all() as Record<string, unknown>[];
    return rows.map(r => ({ id: r.id as string, name: r.name as string, address: r.address as string, is_active: !!r.is_active, avg_wait_mins: r.avg_wait_mins as number, store_status: r.store_status as PrintHub["store_status"], latitude: (r.latitude as number | null) ?? null, longitude: (r.longitude as number | null) ?? null }));
  }
  const sb = await createServiceSupabase(); if (!sb) return [];
  const { data } = await sb.from("print_hubs").select("*").eq("is_active", true).order("name");
  return (data ?? []) as HubRow[];
}

export async function setHubStatusDb(id: string, store_status: PrintHub["store_status"]) {
  if (mode === "local") {
    const db = (await import("./db")).default;
    db.prepare("UPDATE print_hubs SET store_status=? WHERE id=?").run(store_status, id);
    return;
  }
  const sb = await createServiceSupabase(); if (!sb) return;
  await sb.from("print_hubs").update({ store_status }).eq("id", id);
}

export async function getRatesDb(): Promise<Rates> {
  if (mode === "local") return local.getRates();
  const sb = await createServiceSupabase(); if (!sb) return DEFAULT_RATES;
  const { data } = await sb.from("rate_settings").select("*").eq("id", 1).single();
  if (!data) return DEFAULT_RATES;
  return {
    bwSingle: +data.bw_single, bwDouble: +data.bw_double, colorSingle: +data.color_single, colorDouble: +data.color_double,
    a3Multiplier: +data.a3_multiplier, glossyPerPage: +data.glossy_per_page, bindingSpiral: +data.binding_spiral,
    bindingSoft: +data.binding_soft, laminationPerSheet: +data.lamination_per_sheet,
    deliveryFee: +data.delivery_fee, gstPercent: +data.gst_percent,
  };
}

export async function saveRatesDb(r: Rates) {
  if (mode === "local") return local.saveRates(r);
  const sb = await createServiceSupabase(); if (!sb) return;
  await sb.from("rate_settings").update({
    bw_single: r.bwSingle, bw_double: r.bwDouble, color_single: r.colorSingle, color_double: r.colorDouble,
    a3_multiplier: r.a3Multiplier, glossy_per_page: r.glossyPerPage, binding_spiral: r.bindingSpiral,
    binding_soft: r.bindingSoft, lamination_per_sheet: r.laminationPerSheet,
    delivery_fee: r.deliveryFee, gst_percent: r.gstPercent,
  }).eq("id", 1);
}

/* ── orders ───────────────────────────────────────────────────────────────── */
export async function listOrdersDb(): Promise<Order[]> {
  if (mode === "local") { local.purgeExpired(); return local.listOrders(); }
  const sb = await createServiceSupabase(); if (!sb) return [];
  const [{ data: orders }, { data: items }] = await Promise.all([
    sb.from("orders").select(ORDER_COLS).order("created_at", { ascending: false }).limit(200),
    sb.from("order_items").select("*").order("created_at"),
  ]);
  if (!orders) return [];
  return (orders as OrderRow[]).map(o => shape(o, ((items ?? []) as ItemRow[]).filter(i => i.order_id === o.id)));
}

/** Customer lookup by phone — PINs never leave the server on this path. */
export async function lookupOrdersDb(q: { number?: string; phone?: string }): Promise<Order[]> {
  if (mode === "local") {
    if (q.number) {
      const o = local.getOrderByNumber(q.number) ?? local.getOrder(q.number);
      return o ? [o] : [];
    }
    if (q.phone) return local.listOrdersByPhone(q.phone);
    return [];
  }
  const sb = await createServiceSupabase(); if (!sb) return [];
  if (q.number) {
    const o = await getOrderDb(q.number);
    return o ? [o] : [];
  }
  if (q.phone) {
    const variants = [...new Set([q.phone, `91${q.phone}`, `+91${q.phone}`, `0${q.phone}`, q.phone.replace(/^(\d{5})(\d{5})$/, "$1 $2")])];
    const { data: orders } = await sb.from("orders").select(ORDER_COLS).in("customer_phone", variants).order("created_at", { ascending: false }).limit(20);
    if (!orders) return [];
    const ids = (orders as OrderRow[]).map(o => o.id);
    const { data: items } = await sb.from("order_items").select("*").in("order_id", ids).order("created_at");
    return (orders as OrderRow[]).map(o => ({ ...shape(o, ((items ?? []) as ItemRow[]).filter(i => i.order_id === o.id)), pickupPin: "" }));
  }
  return [];
}

/** True once the customer's OTP has been verified for this order (production purge gate). */
export async function otpVerifiedDb(orderId: string): Promise<boolean> {
  if (mode === "local") {
    const s = local.getOtpState(orderId);
    if (!s) return false;
    // local.getOtpState doesn't expose verified_at; check via order status path
    const db = (await import("./db")).default;
    const row = db.prepare("SELECT otp_verified_at FROM orders WHERE id=?").get(orderId) as { otp_verified_at: string | null } | undefined;
    return !!row?.otp_verified_at;
  }
  const sb = await createServiceSupabase(); if (!sb) return false;
  const { data } = await sb.from("orders").select("otp_verified_at").eq("id", orderId).maybeSingle();
  return !!data?.otp_verified_at;
}

export async function getOrderDb(id: string): Promise<Order | null> {
  if (mode === "local") return local.getOrder(id) ?? local.getOrderByNumber(id);
  const sb = await createServiceSupabase(); if (!sb) return null;
  const byId = await sb.from("orders").select(ORDER_COLS).eq("id", id).maybeSingle();
  const { data: o } = byId.data ? byId : await sb.from("orders").select(ORDER_COLS).eq("order_number", id).maybeSingle();
  if (!o) return null;
  const { data: items } = await sb.from("order_items").select("*").eq("order_id", (o as OrderRow).id);
  return shape(o as OrderRow, (items ?? []) as ItemRow[]);
}

/**
 * Secure handover: verify the customer's secret code against the order.
 * On success the order is collected and files are purged immediately.
 * Returns the policy verdict (with attemptsLeft on failure).
 */
export async function verifyHandoverDb(orderId: string, code: string): Promise<OtpVerdict & { order?: Order }> {
  if (mode === "local") {
    const s = local.getOtpState(orderId);
    if (!s) return { ok: false, reason: "wrong_code", attemptsLeft: 0, message: "Order not found." };
    const verdict = judgeOtp({
      code, expected: s.pickup_pin, attempts: s.otp_attempts,
      lockedUntil: s.otp_locked_until, orderStatus: s.order_status, paymentStatus: s.payment_status,
    });
    if (!verdict.ok) {
      if (verdict.reason === "wrong_code") {
        const attempts = s.otp_attempts + 1;
        local.recordOtpFailure(orderId, attempts, nextLock(attempts));
      }
      return verdict;
    }
    local.recordOtpSuccess(orderId);
    local.setOrderStatus(orderId, "collected"); // purges files
    return { ok: true, order: local.getOrder(orderId) ?? undefined };
  }

  const sb = await createServiceSupabase();
  if (!sb) return { ok: false, reason: "wrong_code", attemptsLeft: 0, message: "Database unavailable." };
  const { data: row } = await sb.from("orders")
    .select("pickup_pin,payment_status,order_status,otp_attempts,otp_locked_until").eq("id", orderId).maybeSingle();
  if (!row) return { ok: false, reason: "wrong_code", attemptsLeft: 0, message: "Order not found." };
  const verdict = judgeOtp({
    code, expected: row.pickup_pin, attempts: row.otp_attempts ?? 0,
    lockedUntil: row.otp_locked_until ?? null, orderStatus: row.order_status, paymentStatus: row.payment_status,
  });
  if (!verdict.ok) {
    if (verdict.reason === "wrong_code") {
      const attempts = (row.otp_attempts ?? 0) + 1;
      await sb.from("orders").update({ otp_attempts: attempts, otp_locked_until: nextLock(attempts) }).eq("id", orderId);
    }
    return verdict;
  }
  await sb.from("orders").update({ otp_attempts: 0, otp_locked_until: null, otp_verified_at: new Date().toISOString() }).eq("id", orderId);
  await setOrderStatusDb(orderId, "collected"); // purges files
  return { ok: true, order: (await getOrderDb(orderId)) ?? undefined };
}

export interface CreateInput {
  customerName: string; customerPhone: string; hubId: string | null;
  fulfillmentType: Order["fulfillmentType"]; deliveryAddress: string | null;
  items: Omit<OrderItem, "orderId" | "storagePath" | "isFilePurged">[];
  files: { itemId: string; name: string; bytes: Buffer }[];
}

/** Generates order number + PIN server-side, recomputes total, stores files. */
export async function createOrderDb(input: CreateInput): Promise<Order> {
  const orderNumber = makeOrderNumber();
  const pickupPin = makePin();
  if (mode === "local") {
    return local.createOrder({ ...input, orderNumber, pickupPin });
  }
  const rates = await getRatesDb();
  const specs = input.items.map(i => ({ colorMode: i.colorMode, sides: i.sides, paperType: i.paperType, binding: i.binding, copies: i.copies, billablePages: i.billablePages }));
  const bill = computeBill(specs, input.fulfillmentType, false, rates);
  const sb = await createServiceSupabase();
  if (!sb) throw new Error("Supabase unavailable");

  const orderId = randomUUID();
  const paths = new Map<string, string>();
  for (const f of input.files) {
    const safe = f.name.replace(/[^\w.\-]+/g, "_");
    const rel = `${orderId}/${f.itemId}-${safe}`;
    const { error } = await sb.storage.from(BUCKET).upload(rel, f.bytes, { contentType: contentType(f.name), upsert: true });
    if (!error) paths.set(f.itemId, rel);
  }
  const { error: oErr } = await sb.from("orders").insert({
    id: orderId, order_number: orderNumber, pickup_pin: pickupPin, customer_name: input.customerName,
    customer_phone: input.customerPhone, hub_id: input.hubId, fulfillment_type: input.fulfillmentType,
    delivery_address: input.deliveryAddress, total_amount: bill.total, payment_status: "pending", order_status: "queued",
  });
  if (oErr) throw new Error(oErr.message);
  const { error: iErr } = await sb.from("order_items").insert(input.items.map((i, idx) => ({
    id: i.id, order_id: orderId, file_name: i.fileName, file_storage_path: paths.get(i.id) ?? null,
    detected_pages: i.detectedPages, page_range: i.pageRange, billable_pages: i.billablePages,
    color_mode: i.colorMode, sides: i.sides, paper_type: i.paperType, orientation: i.orientation,
    binding: i.binding, copies: i.copies, item_total: itemTotal(specs[idx], rates), is_file_purged: false,
  })));
  if (iErr) throw new Error(iErr.message);
  return (await getOrderDb(orderId))!;
}

export async function markPaidDb(id: string, ref?: string) {
  if (mode === "local") { local.setPayment(id, "paid", ref); return; }
  const sb = await createServiceSupabase(); if (!sb) return;
  await sb.from("orders").update({ payment_status: "paid", payment_ref: ref ?? null }).eq("id", id);
}

export async function setOrderStatusDb(id: string, status: Order["orderStatus"]) {
  if (mode === "local") { local.setOrderStatus(id, status); return; }
  const sb = await createServiceSupabase(); if (!sb) return;
  await sb.from("orders").update({ order_status: status }).eq("id", id);
  if (status === "collected") await purgeOrderDb(id);
}

/** Delete files from Storage + flag purged (handover / 15-min auto-purge). */
export async function purgeOrderDb(id: string) {
  if (mode === "local") { local.purgeOrderFiles(id); return; }
  const sb = await createServiceSupabase(); if (!sb) return;
  const { data: items } = await sb.from("order_items").select("file_storage_path").eq("order_id", id).eq("is_file_purged", false);
  const paths = ((items ?? []) as { file_storage_path: string | null }[]).map(i => i.file_storage_path).filter(Boolean) as string[];
  if (paths.length) await sb.storage.from(BUCKET).remove(paths);
  await sb.from("order_items").update({ is_file_purged: true, file_storage_path: null }).eq("order_id", id);
}

/** 60-second signed URL for the operator to print (Supabase mode) / local file route / null. */
export async function signedFileUrl(itemId: string): Promise<string | null> {
  if (mode === "local") return `/api/files/${itemId}`;
  const sb = await createServiceSupabase(); if (!sb) return null;
  const { data: item } = await sb.from("order_items").select("file_storage_path,is_file_purged").eq("id", itemId).single();
  if (!item?.file_storage_path || item.is_file_purged) return null;
  const { data } = await sb.storage.from(BUCKET).createSignedUrl(item.file_storage_path, 60);
  return data?.signedUrl ?? null;
}

/** Stream local file bytes (local mode only). */
export function localFileBytes(itemId: string): { name: string; bytes: Buffer } | null {
  const db = require("./db").default as import("better-sqlite3").Database;
  const row = db.prepare("SELECT file_name,file_storage_path,is_file_purged FROM order_items WHERE id=?")
    .get(itemId) as { file_name: string; file_storage_path: string | null; is_file_purged: number } | undefined;
  if (!row?.file_storage_path || row.is_file_purged) return null;
  const disk = local.filePathOnDisk(row.file_storage_path);
  if (!disk) return null;
  const fs = require("fs") as typeof import("fs");
  return { name: row.file_name, bytes: fs.readFileSync(disk) };
}

function contentType(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  return ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png"
    : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "application/octet-stream";
}
