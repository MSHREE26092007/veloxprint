"use client";
import type { Order, OrderStatus, PrintHub } from "@/types/print";
import type { Rates } from "@/lib/pricing";
import { normalizeOrderNumber, normalizePhone } from "@/lib/customer";

export type Hub = PrintHub;
export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); this.name = "ApiError"; }
}

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError((body as { error?: string }).error ?? `Request failed (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

/** A terminal secret lasts only for the current browser session. */
let terminalSecret: string | null = null;
export function getAdminSecret(): string | null {
  try { return sessionStorage.getItem("velox_admin_secret") ?? terminalSecret; } catch { return terminalSecret; }
}
export function setAdminSecret(value: string | null) {
  terminalSecret = value;
  try {
    localStorage.removeItem("velox_admin_secret"); // retire the old persistent secret
    if (value) sessionStorage.setItem("velox_admin_secret", value);
    else sessionStorage.removeItem("velox_admin_secret");
  } catch { /* Session memory remains usable with storage disabled. */ }
}
export function adminHeaders(): Record<string, string> {
  const secret = getAdminSecret();
  return secret ? { "x-velox-admin": secret } : {};
}

interface SavedOrderAccess { id: string; orderNumber: string; token: string; createdAt: string }
const ACCESS_KEY = "velox_order_access_v1";
let accessMemory: SavedOrderAccess[] = [];
let memoryOnly = false;

// Clear only customer data for this storefront. Operator sessions and server orders are independent.
export function clearCustomerData(): boolean {
  accessMemory = [];
  memoryOnly = false;
  let cleared = true;
  for (const key of [ACCESS_KEY, "velox_last_order", "velox_name", "velox_phone", "velox_hub", "velox_location"]) {
    try { localStorage.removeItem(key); } catch { cleared = false; }
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("velox-orders-changed"));
  return cleared;
}

export function savedOrderAccess(): SavedOrderAccess[] {
  try {
    const raw = localStorage.getItem(ACCESS_KEY);
    if (memoryOnly) return accessMemory;
    if (!raw) return (accessMemory = []);
    const data: unknown = JSON.parse(raw);
    if (Array.isArray(data)) accessMemory = data.filter((entry): entry is SavedOrderAccess =>
      typeof entry?.id === "string" && typeof entry?.orderNumber === "string" &&
      typeof entry?.token === "string" && entry.token.length >= 32 && typeof entry?.createdAt === "string");
  } catch { /* Fall back to memory if storage is unavailable. */ }
  return accessMemory;
}
export function rememberOrderAccess(order: Order & { accessToken?: string }): void {
  if (!order.accessToken) return;
  accessMemory = [
    { id: order.id, orderNumber: order.orderNumber, token: order.accessToken, createdAt: order.createdAt },
    ...savedOrderAccess().filter(saved => saved.id !== order.id),
  ].slice(0, 50);
  try {
    localStorage.setItem(ACCESS_KEY, JSON.stringify(accessMemory));
    memoryOnly = false;
  } catch { memoryOnly = true; }
  try { localStorage.setItem("velox_last_order", order.orderNumber); } catch { /* Optional preference. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("velox-orders-changed"));
}
function normalizedOrderKey(value: string): string {
  const key = value.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)
    ? key.toLowerCase()
    : normalizeOrderNumber(key);
}
export function orderAccessHeaders(idOrNumber: string): Record<string, string> {
  const key = normalizedOrderKey(idOrNumber);
  const saved = savedOrderAccess().find(order => normalizedOrderKey(order.id) === key || normalizedOrderKey(order.orderNumber) === key);
  return saved ? { "x-velox-order": saved.token } : {};
}
export const orderHeaders = orderAccessHeaders;

export const fetchHubs = (all = false) => fetch(`/api/hubs${all ? "?all=1" : ""}`, { cache: "no-store", headers: all ? adminHeaders() : {} }).then(r => j<Hub[]>(r));
export const fetchRates = () => fetch("/api/rates", { cache: "no-store" }).then(r => j<Rates>(r));
export const saveRates = (rates: Rates) =>
  fetch("/api/rates", { method: "PUT", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(rates) }).then(r => j<Rates>(r));
export const saveHub = (hub: Omit<Hub, "id"> & { id?: string }) =>
  fetch("/api/hubs", { method: "PUT", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(hub) }).then(r => j<Hub>(r));
export const fetchOrders = () => fetch("/api/orders", { cache: "no-store", headers: adminHeaders() }).then(r => j<Order[]>(r));
/** Operator search queries the database, including orders outside the recent queue. */
export async function searchOperatorOrders(query: string): Promise<Order[]> {
  const phone = normalizePhone(query);
  const field = /^[+\d\s()-]+$/.test(query.trim()) && /^\d{10}$/.test(phone) ? "phone" : "number";
  const value = field === "phone" ? phone : normalizeOrderNumber(query);
  const response = await fetch(`/api/orders?${field}=${encodeURIComponent(value)}`, { cache: "no-store", headers: adminHeaders() });
  if (response.status === 404) return [];
  return j<Order[]>(response);
}
export const fetchOrder = (idOrNumber: string) =>
  fetch(`/api/orders?id=${encodeURIComponent(idOrNumber)}`, { cache: "no-store", headers: Object.keys(orderAccessHeaders(idOrNumber)).length ? orderAccessHeaders(idOrNumber) : adminHeaders() }).then(r => j<Order>(r));

/** Recent orders are retrieved with this device's individual order credentials. */
export async function fetchMyOrders(phone?: string): Promise<Order[]> {
  const saved = savedOrderAccess().slice(0, 50);
  const results: PromiseSettledResult<Order>[] = new Array(saved.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(4, saved.length) }, async () => {
    while (next < saved.length) {
      const index = next++;
      try { results[index] = { status: "fulfilled", value: await fetchOrder(saved[index].orderNumber) }; }
      catch (reason) { results[index] = { status: "rejected", reason }; }
    }
  }));
  const networkFailure = results.find(result => result.status === "rejected" && (!(result.reason instanceof ApiError) || ![401, 403, 404].includes(result.reason.status)));
  if (networkFailure?.status === "rejected" && !results.some(result => result.status === "fulfilled")) throw networkFailure.reason;
  return results.flatMap(result => result.status === "fulfilled" ? [result.value] : [])
    .filter(order => !phone || normalizePhone(order.customerPhone) === normalizePhone(phone))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const fetchOrderByNumber = async (number: string): Promise<Order[]> => [await fetchOrder(number)];
export async function recoverOrderAccess(orderNumber: string, phone: string, pin: string): Promise<Order> {
  const order = await fetch("/api/orders/access", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderNumber, phone, pin }),
  }).then(r => j<Order & { accessToken: string }>(r));
  rememberOrderAccess(order);
  return order;
}

export interface CreateOrderPayload {
  expectedTotalPaise?: number;
  retryKey?: string;
  customerName: string; customerPhone: string; hubId: string | null;
  fulfillmentType: "pickup" | "delivery"; deliveryAddress: string | null;
  items: Order["items"];
}
export async function createOrder(payload: CreateOrderPayload, files: { itemId: string; file: File }[]): Promise<Order> {
  const form = new FormData();
  form.append("meta", JSON.stringify(payload));
  for (const file of files) form.append(`file_${file.itemId}`, file.file);
  const order = await fetch("/api/orders/create", { method: "POST", body: form }).then(r => j<Order & { accessToken: string }>(r));
  rememberOrderAccess(order);
  return order;
}

export async function submitUpiProof(order: Order, transactionId: string, screenshot: File) {
  const form = new FormData();
  form.set("transactionId", transactionId);
  form.set("screenshot", screenshot);
  if (order.upiProof) form.set("previousVersion", order.upiProof.version);
  return j<NonNullable<Order["upiProof"]>>(await fetch("/api/orders/upi-proof?orderId=" + encodeURIComponent(order.id), {
    method: "POST", headers: orderAccessHeaders(order.id), body: form,
  }));
}

export async function fetchUpiScreenshot(id: string, version: string, signal: AbortSignal) {
  const params = new URLSearchParams({ orderId: id, version });
  const response = await fetch("/api/orders/upi-proof?" + params, { headers: adminHeaders(), cache: "no-store", signal });
  if (!response.ok) return j<never>(response);
  return response.blob();
}

/** Only an authenticated operator can confirm a payment received at the counter. */
export const markPaid = (orderId: string, paymentRef?: string, proofVersion?: string) =>
  fetch("/api/orders/verify-upi", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId, paymentRef, proofVersion }),
  }).then(r => j<Order>(r));
export const setOrderStatus = (orderId: string, status: OrderStatus) =>
  fetch("/api/orders/status", {
    method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId, status }),
  }).then(r => j<Order>(r));
export const purgeOrder = (orderId: string) =>
  fetch("/api/orders/purge", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ orderId }),
  }).then(r => j<{ ok: boolean; order: Order }>(r));

export interface OtpResult { ok: boolean; reason?: string; attemptsLeft?: number; message?: string; order?: Order }
export async function verifyHandover(orderId: string, code: string): Promise<OtpResult> {
  const res = await fetch("/api/orders/verify-handover", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ orderId, code }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !body?.message) throw new ApiError(body?.error ?? `Handover failed (${res.status})`, res.status);
  return body as OtpResult;
}
export const setHubStatus = (id: string, store_status: Hub["store_status"], is_active?: boolean) =>
  fetch("/api/hubs", { method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ id, store_status, is_active }) })
    .then(r => j<{ ok: true; hub: Hub }>(r)).then(result => result.hub);

/** Fetch private files with authorization, never put the terminal secret in a URL. */
export async function downloadFile(itemId: string, fileName: string): Promise<void> {
  const preview = window.open("about:blank", "_blank");
  if (preview) preview.opener = null;
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(itemId)}?signed=1`, { headers: adminHeaders(), cache: "no-store" });
    if (!res.ok) { await j<never>(res); return; }
    let url: string;
    let temporary = false;
    if (res.headers.get("content-type")?.includes("application/json")) {
      ({ url } = await j<{ url: string }>(res));
      if (new URL(url).protocol !== "https:") throw new Error("The file service returned an invalid link.");
    } else {
      url = URL.createObjectURL(await res.blob()); temporary = true;
    }
    if (preview) preview.location.href = url;
    else {
      const link = document.createElement("a");
      link.href = url; link.download = fileName; link.rel = "noopener noreferrer";
      document.body.append(link); link.click(); link.remove();
    }
    if (temporary) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (cause) { preview?.close(); throw cause; }
}
