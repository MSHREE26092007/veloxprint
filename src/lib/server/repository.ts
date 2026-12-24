import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { createServiceSupabase, isSupabaseConfigured } from "@/lib/supabase/server";
import { computeBill, itemTotal, type Rates } from "@/lib/pricing";
import { normalizePhone, phoneLookupVariants } from "@/lib/customer";
import type { Order, OrderItem, PrintHub } from "@/types/print";
import type { OtpVerdict } from "@/lib/otp";
import type { PaymentConfirmation } from "./orders";
import { acceptsOrders, allowsPrivateTest, isSampleHub, shopReadinessProblems } from "@/lib/hubs";
import { ApiError, verifyReviewedTotal } from "./http";

/** SQLite is loaded only in local mode; importing this module never opens a database on disk. */
export const mode: "supabase" | "local" = isSupabaseConfigured ? "supabase" : "local";
export const BUCKET = "print-documents";
const ORDER_COLS = "*, print_hubs(name)";

interface OrderRow {
  id: string; order_number: string; pickup_pin: string; customer_name: string; customer_phone: string;
  hub_id: string | null; fulfillment_type: Order["fulfillmentType"]; delivery_address: string | null;
  total_amount: number; payment_status: Order["paymentStatus"]; payment_ref: string | null;
  order_status: Order["orderStatus"]; created_at: string; print_hubs?: { name: string } | null;
  razorpay_order_id?: string | null; payment_id?: string | null; payment_method?: Order["paymentMethod"];
}
interface ItemRow {
  id: string; order_id: string; file_name: string; file_storage_path: string | null; detected_pages: number;
  page_range: string; billable_pages: number; color_mode: OrderItem["colorMode"]; sides: OrderItem["sides"];
  paper_type: OrderItem["paperType"]; orientation: OrderItem["orientation"]; binding: OrderItem["binding"];
  copies: number; item_total: number; is_file_purged: boolean; created_at?: string;
}
function shape(o: OrderRow, items: ItemRow[]): Order {
  return {
    id: o.id, orderNumber: o.order_number, pickupPin: o.pickup_pin, customerName: o.customer_name,
    customerPhone: o.customer_phone, hubId: o.hub_id, hubName: o.print_hubs?.name,
    fulfillmentType: o.fulfillment_type, deliveryAddress: o.delivery_address,
    totalAmount: Number(o.total_amount), paymentStatus: o.payment_status, paymentRef: o.payment_ref,
    razorpayOrderId: o.razorpay_order_id ?? null, paymentId: o.payment_id ?? null, paymentMethod: o.payment_method ?? null,
    orderStatus: o.order_status, createdAt: o.created_at,
    items: items.map(i => ({
      id: i.id, orderId: i.order_id, fileName: i.file_name, storagePath: i.file_storage_path,
      detectedPages: i.detected_pages, pageRange: i.page_range, billablePages: i.billable_pages,
      colorMode: i.color_mode, sides: i.sides, paperType: i.paper_type, orientation: i.orientation,
      binding: i.binding, copies: i.copies, itemTotal: Number(i.item_total), isFilePurged: !!i.is_file_purged,
    })),
  };
}
async function service() {
  const client = await createServiceSupabase();
  if (!client) throw new Error("Supabase is not configured");
  return client;
}
function fail(error: { message: string; code?: string } | null, duplicateMessage?: string) {
  if (!error) return;
  if (error.code === "P0001") throw new ApiError(error.message, 409);
  // PostgreSQL details may contain private values and SQL identifiers. Only
  // application-owned messages are safe to send back for constraint conflicts.
  if (error.code?.startsWith("23")) {
    const message = error.code === "23505"
      ? duplicateMessage ?? "A matching record already exists. Refresh and try again."
      : error.code === "23503"
        ? "A linked record is no longer available. Refresh and try again."
        : "Some details are missing or invalid. Check your entries and try again.";
    throw new ApiError(message, 409);
  }
  throw new Error(`Database operation failed: ${error.message}`);
}
async function fetchItems(ids: string[]): Promise<ItemRow[]> {
  if (!ids.length) return [];
  const sb = await service();
  const allowedOrders = new Set(ids);
  const items: ItemRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    let query = sb.from("order_items").select("*").in("order_id", ids).order("id", { ascending: true }).limit(500);
    if (cursor) query = query.gt("id", cursor);
    const { data, error } = await query; fail(error);
    const page = (data ?? []) as ItemRow[];
    if (!page.length) break;
    for (const item of page) {
      if (typeof item.id !== "string" || !allowedOrders.has(item.order_id) || (cursor !== undefined && item.id <= cursor)) {
        throw new Error("Document listing did not advance safely. Please retry.");
      }
      cursor = item.id;
      items.push(item);
    }
    // The server may cap responses below our requested page size. Only an
    // empty page proves this cursor has reached the end of the matching rows.
  }
  return items.sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id.localeCompare(b.id));
}

export async function listHubs(includeInactive = false): Promise<PrintHub[]> {
  if (mode === "local") {
    const db = (await import("./db")).default;
    const rows = db.prepare(`SELECT * FROM print_hubs ${includeInactive ? "" : "WHERE is_active=1"} ORDER BY name`).all() as PrintHub[];
    return rows.map(r => ({ ...r, is_active: Boolean(r.is_active) }));
  }
  const sb = await service();
  let query = sb.from("print_hubs").select("*").order("name");
  if (!includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query; fail(error);
  return (data ?? []) as PrintHub[];
}
export interface HubInput {
  id?: string; name: string; address: string; latitude?: number | null; longitude?: number | null;
  avg_wait_mins: number; is_active: boolean; store_status: PrintHub["store_status"];
}
export async function saveHubDb(input: HubInput): Promise<PrintHub> {
  const hub: PrintHub = { ...input, id: input.id || randomUUID(), latitude: input.latitude ?? null, longitude: input.longitude ?? null };
  if (mode === "local") {
    const db = (await import("./db")).default;
    db.prepare(`INSERT INTO print_hubs(id,name,address,latitude,longitude,avg_wait_mins,is_active,store_status) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,address=excluded.address,latitude=excluded.latitude,longitude=excluded.longitude,
      avg_wait_mins=excluded.avg_wait_mins,is_active=excluded.is_active,store_status=excluded.store_status`)
      .run(hub.id, hub.name, hub.address, hub.latitude, hub.longitude, hub.avg_wait_mins, hub.is_active ? 1 : 0, hub.store_status);
  } else {
    const sb = await service();
    const { id, ...fields } = hub;
    // Editing an existing shop must not try to insert a new row.
    const table = sb.from("print_hubs");
    const mutation = input.id ? table.update(fields).eq("id", id) : table.insert(hub);
    const { data, error } = await mutation.select("*").maybeSingle();
    fail(error);
    if (!data || data.id !== hub.id || data.is_active !== hub.is_active || data.store_status !== hub.store_status) {
      throw new ApiError("The database did not confirm the requested shop availability. Refresh before editing again.", 409);
    }
    return data as PrintHub;
  }
  return hub;
}
export async function setHubStatusDb(shop: PrintHub, status: PrintHub["store_status"], active: boolean) {
  // A concurrent close or deactivation takes precedence over an old status toggle.
  const conflict = "The shop changed while saving. Refresh and check the current availability.";
  if (mode === "local") {
    const db = (await import("./db")).default;
    const result = db.prepare(`UPDATE print_hubs SET store_status=?, is_active=?
      WHERE id=? AND store_status=? AND is_active=?`)
      .run(status, Number(active), shop.id, shop.store_status, Number(shop.is_active));
    if (!result.changes) throw new ApiError(conflict, 409);
    return;
  }
  const sb = await service();
  const { data, error } = await sb.from("print_hubs")
    .update({ store_status: status, is_active: active })
    .eq("id", shop.id).eq("store_status", shop.store_status).eq("is_active", shop.is_active)
    .select("id,store_status,is_active").maybeSingle();
  if (error?.code === "42501") {
    throw new ApiError("Supabase denied the shop update. Check the server key and print_hubs update permissions in the connected project.", 403);
  }
  fail(error);
  if (!data || data.id !== shop.id || data.is_active !== active || data.store_status !== status)
    throw new ApiError(conflict, 409);
}
export async function getRatesDb(): Promise<Rates> {
  if (mode === "local") return (await import("./orders")).getRates();
  const sb = await service(); const { data: r, error } = await sb.from("rate_settings").select("*").eq("id", 1).single(); fail(error);
  if (!r) throw new Error("Rate card is missing");
  return {
    bwSingle: +r.bw_single, bwDouble: +r.bw_double, colorSingle: +r.color_single, colorDouble: +r.color_double,
    a3Multiplier: +r.a3_multiplier, glossyPerPage: +r.glossy_per_page, bindingSpiral: +r.binding_spiral,
    bindingSoft: +r.binding_soft, laminationPerSheet: +r.lamination_per_sheet,
    deliveryFee: +r.delivery_fee, gstPercent: +r.gst_percent,
  };
}
export async function saveRatesDb(r: Rates) {
  if (mode === "local") return (await import("./orders")).saveRates(r);
  const sb = await service(); const { error } = await sb.from("rate_settings").upsert({
    id: 1, bw_single: r.bwSingle, bw_double: r.bwDouble, color_single: r.colorSingle, color_double: r.colorDouble,
    a3_multiplier: r.a3Multiplier, glossy_per_page: r.glossyPerPage, binding_spiral: r.bindingSpiral,
    binding_soft: r.bindingSoft, lamination_per_sheet: r.laminationPerSheet, delivery_fee: r.deliveryFee, gst_percent: r.gstPercent,
  }); fail(error);
}

export async function listOrdersDb(): Promise<Order[]> {
  if (mode === "local") return (await import("./orders")).listOrders();
  const sb = await service();
  const { data, error } = await sb.from("orders").select(ORDER_COLS).order("created_at", { ascending: false }).limit(200); fail(error);
  const orders = (data ?? []) as OrderRow[];
  const items = await fetchItems(orders.map(o => o.id));
  return orders.map(o => shape(o, items.filter(i => i.order_id === o.id)));
}
export async function getOrderDb(key: string): Promise<Order | null> {
  if (mode === "local") {
    const local = await import("./orders"); return local.getOrder(key) ?? local.getOrderByNumber(key);
  }
  const sb = await service();
  const field = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(key) ? "id" : "order_number";
  const { data, error } = await sb.from("orders").select(ORDER_COLS).eq(field, key).maybeSingle(); fail(error);
  return data ? shape(data as OrderRow, await fetchItems([data.id])) : null;
}
/** Internal operator search. HTTP handlers must not expose phone-only lookups to customers. */
export async function lookupOrdersDb(q: { number?: string; phone?: string }): Promise<Order[]> {
  if (q.number) { const order = await getOrderDb(q.number); return order ? [order] : []; }
  if (!q.phone) return [];
  const variants = phoneLookupVariants(q.phone);
  if (!variants.length) return [];
  if (mode === "local") return (await import("./orders")).listOrdersByPhone(q.phone);
  const sb = await service();
  const { data, error } = await sb.from("orders").select(ORDER_COLS).in("customer_phone", variants)
    .order("created_at", { ascending: false }).limit(200); fail(error);
  const orders = (data ?? []) as OrderRow[];
  const items = await fetchItems(orders.map(o => o.id));
  return orders.map(o => ({ ...shape(o, items.filter(i => i.order_id === o.id)), pickupPin: "" }));
}
export async function getOrderAccessHashDb(id: string): Promise<string | null> {
  if (mode === "local") return (await import("./orders")).getOrderAccessHash(id);
  const sb = await service(); const { data, error } = await sb.from("orders").select("access_token_hash").eq("id", id).maybeSingle(); fail(error);
  return data?.access_token_hash ?? null;
}
export async function recoverOrderAccessDb(number: string, phone: string, pin: string, hash: string): Promise<Order | null> {
  if (mode === "local") return (await import("./orders")).recoverOrderAccess(number, phone, pin, hash);
  const sb = await service();
  const { data, error } = await sb.rpc("velox_recover_order_access", { p_number: number, p_phone: normalizePhone(phone), p_pin: pin, p_hash: hash }); fail(error);
  return typeof data === "string" ? getOrderDb(data) : null;
}

export interface CreateInput {
  /** Set only after server verification of an operator-issued test pass. */
  operatorTest?: boolean;
  accessTokenHash: string; customerName: string; customerPhone: string; hubId: string | null;
  fulfillmentType: Order["fulfillmentType"]; deliveryAddress: string | null;
  expectedTotalPaise?: number;
  items: Omit<OrderItem, "orderId" | "storagePath" | "isFilePurged">[];
  files: { itemId: string; name: string; bytes: Buffer }[];
}

/** Input files are validated/counts derived on the server before reaching this transaction. */
export async function createOrderDb(input: CreateInput, checkoutId?: string): Promise<Order> {
  if (!/^[a-f\d]{64}$/i.test(input.accessTokenHash)) throw new ApiError("A secure order access token is required");
  const ids = new Map(input.items.map(item => [item.id, randomUUID()]));
  const normalized = {
    ...input,
    items: input.items.map(item => ({ ...item, id: ids.get(item.id)! })),
    files: input.files.map(file => ({ ...file, itemId: ids.get(file.itemId)! })),
  };
  if (normalized.files.some(f => !f.itemId) || normalized.items.some(i => !normalized.files.some(f => f.itemId === i.id))) {
    throw new ApiError("Every print item must have a matching document upload");
  }
  const pickupPin = String(randomInt(1000, 10_000));
  const test = input.operatorTest === true;
  const number = () => `${test ? "VP-TEST-" : "VP-"}${randomInt(10_000_000, 100_000_000)}`;
  if (mode === "local") {
    const local = await import("./orders");
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return local.createOrder({ ...normalized, orderNumber: number(), pickupPin }, checkoutId); }
      catch (error) { if (!(error instanceof Error && error.message.includes("orders.order_number")) || attempt === 2) throw error; }
    }
    throw new Error("Could not allocate an order number");
  }
  const sb = await service();
  const hubs = await listHubs(test);
  if (!hubs.some(h => h.id === input.hubId && (test ? allowsPrivateTest(h) :
    acceptsOrders(h) && (process.env.NODE_ENV !== "production" || !isSampleHub(h)))))
    throw new ApiError("Select an available print hub", 409);
  const rates = await getRatesDb();
  const bill = computeBill(normalized.items, input.fulfillmentType, rates.gstPercent > 0, rates);
  if (!Number.isFinite(bill.total) || bill.total < 0 || bill.total > 9_999_999) {
    throw new ApiError("The order total is outside the supported range. Split this order or contact the shop.");
  }
  verifyReviewedTotal(bill.total, input.expectedTotalPaise);
  const id = checkoutId ?? randomUUID();
  const paths = new Map<string, string>();
  let committed = false;
  let cleanupSafe = true;
  try {
    for (const file of normalized.files) {
      const safeName = file.name.replace(/[^\w.\-]+/g, "_").slice(-160);
      const storagePath = `${id}/${file.itemId}-${safeName}`;
      paths.set(file.itemId, storagePath);
      const { error } = await sb.storage.from(BUCKET).upload(storagePath, file.bytes, { contentType: contentType(file.name), upsert: false });
      if (error) throw new Error("A document could not be uploaded. Please retry your order.");
    }
    const order = {
      id, order_number: number(), pickup_pin: pickupPin, access_token_hash: input.accessTokenHash,
      customer_name: input.customerName, customer_phone: input.customerPhone, hub_id: input.hubId,
      fulfillment_type: input.fulfillmentType, delivery_address: input.deliveryAddress,
      total_amount: bill.total, payment_status: "pending", order_status: "queued",
    };
    const items = normalized.items.map(item => ({
      id: item.id, order_id: id, file_name: item.fileName, file_storage_path: paths.get(item.id),
      detected_pages: item.detectedPages, page_range: item.pageRange, billable_pages: item.billablePages,
      color_mode: item.colorMode, sides: item.sides, paper_type: item.paperType, orientation: item.orientation,
      binding: item.binding, copies: item.copies, item_total: itemTotal(item, rates), is_file_purged: false,
    }));
    for (let attempt = 0; attempt < 3; attempt++) {
      cleanupSafe = false; // A transport timeout does not prove the transaction rolled back.
      const { error } = await sb.rpc(test ? "velox_create_test_order" : "velox_create_order", { p_order: order, p_items: items });
      if (error?.code && /^(22|23|P0)/.test(error.code)) cleanupSafe = true;
      if (error?.code === "23505" && error.message.includes("order_number") && attempt < 2) { order.order_number = number(); continue; }
      fail(error); committed = true; break;
    }
    const created = await getOrderDb(id);
    if (!created) throw new Error("Saved order could not be read");
    return created;
  } catch (error) {
    // A committed transaction may be followed by a lost HTTP response or a
    // transient read failure. Recover the same order, including its pass,
    // only when its stored capability hash matches this creation request.
    if (committed || !cleanupSafe) {
      try {
        const recovered = await getOrderDb(id);
        if (recovered && await getOrderAccessHashDb(recovered.id) === input.accessTokenHash) return recovered;
      } catch { /* Unknown commit state: retain uploads for reconciliation. */ }
    }
    if (!committed && cleanupSafe && paths.size) {
      const { error: cleanupError } = await sb.storage.from(BUCKET).remove([...paths.values()]);
      if (cleanupError) console.error("Order upload cleanup needs a retry", { orderId: id });
    }
    throw error;
  }
}

export async function attachPaymentOrder(id: string, providerOrderId: string): Promise<Order> {
  if (mode === "local") return (await import("./orders")).attachPaymentOrder(id, providerOrderId);
  const sb = await service(); const { error } = await sb.rpc("velox_attach_payment_order", { p_id: id, p_provider_order_id: providerOrderId });
  fail(error, "This payment order is already linked to another order. Refresh the order or contact the shop.");
  const order = await getOrderDb(id); if (!order) throw new ApiError("Order not found", 404); return order;
}
export async function getOrderByPaymentOrder(providerOrderId: string): Promise<Order | null> {
  if (mode === "local") return (await import("./orders")).getOrderByPaymentOrder(providerOrderId);
  const sb = await service(); const { data, error } = await sb.from("orders").select("id").eq("razorpay_order_id", providerOrderId).maybeSingle(); fail(error);
  return data ? getOrderDb(data.id) : null;
}
// Compare the exact pending reference in the write itself. Two simultaneous
// submissions, or an operator confirming an older image, cannot overwrite it.
async function updatePendingPayment(id: string, previous: string | null, values: {
  payment_ref: string; payment_status?: "paid"; payment_id?: string; payment_method?: "manual";
}) {
  const sb = await service();
  const query = sb.from("orders").update(values).eq("id", id).eq("payment_status", "pending").eq("order_status", "queued");
  if (!values.payment_id || values.payment_id.startsWith("UPI:")) query.is("razorpay_order_id", null);
  const match = previous === null ? query.is("payment_ref", null) : query.eq("payment_ref", previous);
  const { data, error } = await match.select("id").maybeSingle();
  fail(error, "This payment is already recorded for another order. Check the transaction ID.");
  return !!data;
}

export async function saveProofReference(id: string, previous: string | null, reference: string) {
  if (mode === "local") {
    const db = (await import("./db")).default;
    return db.prepare(`UPDATE orders SET payment_ref=?,updated_at=datetime('now')
      WHERE id=? AND payment_status='pending' AND order_status='queued' AND razorpay_order_id IS NULL AND payment_ref IS ?`)
      .run(reference, id, previous).changes === 1;
  }
  return updatePendingPayment(id, previous, { payment_ref: reference });
}

export async function confirmPayment(id: string, input: PaymentConfirmation): Promise<Order> {
  if (mode === "local") return (await import("./orders")).confirmPayment(id, input);
  if (input.method === "manual" && input.expectedRef !== undefined) {
    const recorded = await updatePendingPayment(id, input.expectedRef, {
      payment_status: "paid", payment_id: input.paymentId, payment_ref: input.paymentId, payment_method: "manual",
    });
    const current = await getOrderDb(id);
    if (!current || (!recorded && (input.expectedRef || current.paymentId !== input.paymentId)))
      throw new ApiError("Payment details changed. Reopen the order and review the latest proof.", 409);
    return current;
  }
  const sb = await service(); const { error } = await sb.rpc("velox_confirm_payment", {
    p_id: id, p_provider_order_id: input.providerOrderId ?? null, p_payment_id: input.paymentId,
    p_method: input.method, p_event_id: input.eventId ?? null,
  }); fail(error, "This payment is already recorded for another order. Check the payment reference or contact the shop.");
  const order = await getOrderDb(id); if (!order) throw new ApiError("Order not found", 404); return order;
}
/** Kept for trusted operator integrations; public callers must use the guarded payment endpoints. */
export async function markPaidDb(id: string, ref?: string) {
  return confirmPayment(id, { method: "manual", paymentId: ref || `manual_${randomUUID()}` });
}
export async function setOrderStatusDb(id: string, status: Order["orderStatus"]) {
  if (mode === "local") (await import("./orders")).setOrderStatus(id, status);
  else {
    const sb = await service(); const { error } = await sb.rpc("velox_set_order_status", { p_id: id, p_status: status }); fail(error);
  }
  if (status === "collected") await purgeOrderDb(id);
}
export async function otpVerifiedDb(id: string): Promise<boolean> {
  if (mode === "local") return (await import("./orders")).otpVerified(id);
  const sb = await service(); const { data, error } = await sb.from("orders").select("otp_verified_at").eq("id", id).maybeSingle(); fail(error);
  return Boolean(data?.otp_verified_at);
}
export async function verifyHandoverDb(id: string, code: string): Promise<OtpVerdict & { order?: Order }> {
  let verdict: OtpVerdict;
  if (mode === "local") verdict = (await import("./orders")).verifyHandover(id, code);
  else {
    const sb = await service(); const { data, error } = await sb.rpc("velox_verify_handover", { p_id: id, p_code: code }); fail(error);
    verdict = data as OtpVerdict;
  }
  if (!verdict.ok) return verdict;
  // A failed delete remains explicitly pending and is retried by the protected cleanup job.
  try { await purgeOrderDb(id); } catch { console.error("Collected order file cleanup pending", { orderId: id }); }
  return { ok: true, order: (await getOrderDb(id)) ?? undefined };
}
export async function purgeOrderDb(id: string) {
  if (mode === "local") return (await import("./orders")).purgeOrderFiles(id);
  const order = await getOrderDb(id);
  if (!order || order.orderStatus !== "collected") throw new ApiError("Only collected orders can be purged", 409);
  const sb = await service();
  const { error: attemptError } = await sb.from("orders").update({ purge_attempted_at: new Date().toISOString() }).eq("id", id); fail(attemptError);
  const pending = order.items.filter(i => !i.isFilePurged);
  let failed = 0;
  for (const item of pending) {
    try {
      if (item.storagePath) {
        const bucket = sb.storage.from(BUCKET);
        const { data, error } = await bucket.remove([item.storagePath]);
        if (error) throw new Error("Document deletion is pending");
        if (!data?.some(file => file.name === item.storagePath)) {
          // An empty/partial delete response is not proof of removal. exists()
          // returns false only for a missing key; permission/network errors throw.
          const { data: exists } = await bucket.exists(item.storagePath);
          if (exists !== false) throw new Error("Document deletion is pending");
        }
      }
      const { error } = await sb.from("order_items").update({ is_file_purged: true, file_storage_path: null }).eq("id", item.id); fail(error);
    } catch { failed++; }
  }
  if (failed) throw new Error("Some documents could not be removed. Retry cleanup.");
}
export interface PurgeResult { purged: number; failed: number }
export async function purgeExpiredFilesDb(): Promise<PurgeResult> {
  if (mode === "local") return (await import("./orders")).purgeExpired();
  const sb = await service();
  const { data, error } = await sb.from("orders").select("id,order_items!inner(is_file_purged)").eq("order_status", "collected").eq("order_items.is_file_purged", false)
    .order("purge_attempted_at", { ascending: true, nullsFirst: true }).order("created_at", { ascending: true }).order("id").limit(100); fail(error);
  const ids = (data ?? []).map(o => o.id as string);
  let purged = 0, failed = 0;
  for (const id of ids) {
    try { await purgeOrderDb(id); purged++; }
    catch { failed++; console.error("Document cleanup still pending", { orderId: id }); }
  }
  return { purged, failed };
}
export async function signedFileUrl(itemId: string): Promise<string | null> {
  if (mode === "local") return `/api/files/${itemId}`;
  const sb = await service();
  const { data: item, error } = await sb.from("order_items").select("order_id,file_storage_path,is_file_purged").eq("id", itemId).maybeSingle(); fail(error);
  if (!item?.file_storage_path || item.is_file_purged) return null;
  const order = await getOrderDb(item.order_id);
  if (!order || order.orderStatus === "collected") return null;
  const { data, error: signedError } = await sb.storage.from(BUCKET).createSignedUrl(item.file_storage_path, 60);
  if (signedError) throw new Error("Document access is temporarily unavailable");
  return data?.signedUrl ?? null;
}
export async function localFileBytes(itemId: string): Promise<{ name: string; bytes: Buffer } | null> {
  if (mode !== "local") return null;
  return (await import("./orders")).fileBytes(itemId);
}
export async function consumeRateLimitDb(key: string, bucket: string, limit: number, windowMs: number): Promise<{ allowed: boolean; retryAfter: number }> {
  if (mode === "local") return (await import("./orders")).consumeRateLimit(key, bucket, limit, windowMs);
  const sb = await service(); const { data, error } = await sb.rpc("velox_consume_rate_limit", { p_key: key, p_bucket: bucket, p_limit: limit, p_window_ms: windowMs }); fail(error);
  return data as { allowed: boolean; retryAfter: number };
}
export async function checkBackendHealthDb(): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  try {
    if (mode === "local") { const db = (await import("./db")).default; db.prepare("SELECT access_token_hash,razorpay_order_id,purge_attempted_at FROM orders LIMIT 1").all(); }
    else {
      const sb = await service();
      const { data: version, error: versionError } = await sb.rpc("velox_schema_version");
      if (versionError || version !== 3) problems.push("Apply all Supabase migrations, including fair document cleanup retries.");
      const { data: bucket, error: bucketError } = await sb.storage.getBucket(BUCKET);
      if (bucketError || !bucket) problems.push("Create the private print-documents Storage bucket.");
      else {
        if (bucket.public) problems.push("The print-documents bucket must be private.");
        if (bucket.versioning_status === "ENABLED" || bucket.versioning_status === "SUSPENDED") {
          problems.push("Use an unversioned print-documents bucket. Enabled or suspended versioning retains deleted document versions.");
        }
      }
    }
    await getRatesDb();
    problems.push(...shopReadinessProblems(await listHubs(true), process.env.NODE_ENV === "production"));
  } catch { problems.push("The configured database or storage is unavailable. Check credentials and migrations."); }
  return { ok: problems.length === 0, problems };
}
function contentType(name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  return ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : "image/jpeg";
}
