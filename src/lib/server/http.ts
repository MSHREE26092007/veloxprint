import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { pendingProof } from "@/lib/upi-proof";
import type { Order } from "@/types/print";

export class ApiError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "ApiError";
  }
}

/** The displayed price is a condition for saving an order, never the source of its price. */
export function verifyReviewedTotal(total: number, expectedTotalPaise?: number) {
  if (expectedTotalPaise !== undefined && Math.round(total * 100) !== expectedTotalPaise)
    throw new ApiError("The total has changed. Check the updated bill and review your order again.", 409);
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

export function apiError(error: unknown) {
  unstable_rethrow(error);
  if (error instanceof ApiError) return json({ error: error.message }, error.status);
  // Database and provider errors may contain internal details.
  console.error("VeloxPrint request failed", error instanceof Error ? error.name : "UnknownError");
  return json({ error: "The service is temporarily unavailable. Please try again shortly." }, 503);
}

export function presentOrder(order: Order, operator = false): Order {
  const proof = pendingProof(order);
  return { ...order, ...(proof && { paymentRef: null, upiProof: proof }), pickupPin: operator ? "" : order.pickupPin,
    items: order.items.map(item => ({ ...item, storagePath: null })) };
}

export async function readJson(req: Request, maxBytes = 16_384): Promise<Record<string, unknown>> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("application/json"))
    throw new ApiError("Send a JSON request.", 415);
  const length = Number(req.headers.get("content-length") ?? 0);
  if (!Number.isFinite(length) || length > maxBytes) throw new ApiError("Request is too large.", 413);
  if (!req.body) throw new ApiError("Request body is required.");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBytes) { await reader.cancel(); throw new ApiError("Request is too large.", 413); }
      chunks.push(next.value);
    }
  } finally { reader.releaseLock(); }
  let data: unknown;
  try { data = JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new ApiError("Request must contain valid JSON."); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new ApiError("Request must contain an object.");
  return data as Record<string, unknown>;
}
