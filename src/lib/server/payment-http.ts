import "server-only";
import { NextResponse } from "next/server";
import { unstable_rethrow } from "next/navigation";
import { getOrderDb } from "./repository";
import { isOrderAuthorized } from "./guard";
import { PaymentError } from "./payments";
import { ApiError, readJson } from "./http";

export const privateHeaders = { "Cache-Control": "private, no-store" };

export async function readPaymentText(req: Request, limit = 8192): Promise<string> {
  const reader = req.body?.getReader();
  if (!reader) throw new PaymentError("Request body is required.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new PaymentError("Request is too large.", 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}

export async function readPaymentBody(req: Request): Promise<Record<string, unknown>> {
  return readJson(req, 8192);
}

export async function authorizedPaymentOrder(req: Request, key: unknown) {
  if (typeof key !== "string" || !key || key.length > 80) throw new PaymentError("Order ID is required.");
  const order = await getOrderDb(key);
  if (!order || !(await isOrderAuthorized(req, order.id))) throw new PaymentError("Order not found or access denied.", 404);
  return order;
}

export function paymentErrorResponse(error: unknown) {
  unstable_rethrow(error);
  if (error instanceof PaymentError || error instanceof ApiError) return NextResponse.json({ error: error.message }, { status: error.status, headers: privateHeaders });
  // Never expose credentials, provider payloads, storage paths, or database errors.
  return NextResponse.json({ error: "Payment could not be updated. Check payment status before trying again." }, { status: 503, headers: privateHeaders });
}

