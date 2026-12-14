"use client";
import type { Order, OrderStatus, PrintHub } from "@/types/print";
import type { Rates } from "@/lib/pricing";

export type Hub = PrintHub;

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const fetchHubs = () => fetch("/api/hubs", { cache: "no-store" }).then(r => j<Hub[]>(r));
export const fetchRates = () => fetch("/api/rates", { cache: "no-store" }).then(r => j<Rates>(r));
export const saveRates = (rates: Rates) =>
  fetch("/api/rates", { method: "PUT", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(rates) }).then(r => j<Rates>(r));

/** Operator secret, set once per terminal (password prompt). Sent on admin APIs only. */
export function getAdminSecret(): string | null {
  try { return localStorage.getItem("velox_admin_secret"); } catch { return null; }
}
export function setAdminSecret(v: string | null) {
  try { v ? localStorage.setItem("velox_admin_secret", v) : localStorage.removeItem("velox_admin_secret"); } catch {}
}
function adminHeaders(): Record<string, string> {
  const s = getAdminSecret();
  return s ? { "x-velox-admin": s } : {};
}

export const fetchOrders = () => fetch("/api/orders", { cache: "no-store" }).then(r => j<Order[]>(r));
export const fetchOrder = (idOrNumber: string) =>
  fetch(`/api/orders?id=${encodeURIComponent(idOrNumber)}`, { cache: "no-store" }).then(r => j<Order>(r));

/** Customer's own orders by phone (for the Track page). */
export const fetchMyOrders = (phone: string) =>
  fetch(`/api/orders?phone=${encodeURIComponent(phone)}`, { cache: "no-store" }).then(r => j<Order[]>(r));

/** Find an order by its VP-#### number (forgiving about #, spaces, lowercase). */
export const fetchOrderByNumber = (number: string) =>
  fetch(`/api/orders?number=${encodeURIComponent(number)}`, { cache: "no-store" }).then(r => j<Order[]>(r));

export interface CreateOrderPayload {
  customerName: string; customerPhone: string; hubId: string | null;
  fulfillmentType: "pickup" | "delivery"; deliveryAddress: string | null;
  items: Order["items"];
}

/** Uploads files + specs to /api/orders/create (server generates number + PIN). */
export async function createOrder(payload: CreateOrderPayload, files: { itemId: string; file: File }[]): Promise<Order> {
  const form = new FormData();
  form.append("meta", JSON.stringify(payload));
  for (const f of files) form.append(`file_${f.itemId}`, f.file);
  const res = await fetch("/api/orders/create", { method: "POST", body: form });
  return j<Order>(res);
}

/** Cash-at-counter confirmation from the operator terminal → /api/orders/verify-upi. */
export const markPaid = (orderId: string, paymentRef?: string) =>
  fetch("/api/orders/verify-upi", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId, paymentRef }),
  }).then(r => j<Order>(r));

export const setOrderStatus = (orderId: string, status: OrderStatus) =>
  fetch("/api/orders/status", {
    method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId, status }),
  }).then(r => j<Order>(r));

/** Handover: collected + permanent Storage deletion. */
export const purgeOrder = (orderId: string) =>
  fetch("/api/orders/purge", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId }),
  }).then(r => j<{ ok: boolean; order: Order }>(r));

/** OTP handover: verify the customer's secret code → collected + files purged. */
export interface OtpResult { ok: boolean; reason?: string; attemptsLeft?: number; message?: string; order?: Order }
export async function verifyHandover(orderId: string, code: string): Promise<OtpResult> {
  const res = await fetch("/api/orders/verify-handover", {
    method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
    body: JSON.stringify({ orderId, code }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && !body?.message) throw new Error(body?.error ?? `Handover failed (${res.status})`);
  return body as OtpResult;
}

export const setHubStatus = (id: string, store_status: Hub["store_status"]) =>
  fetch("/api/hubs", { method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ id, store_status }) })
    .then(r => j<{ ok: boolean }>(r));

export const fileDownloadUrl = (itemId: string) => `/api/files/${itemId}`;
