import { NextRequest, NextResponse } from "next/server";
import { pendingProof } from "@/lib/upi-proof";
import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { ApiError } from "@/lib/server/http";
import { authorizedPaymentOrder, paymentErrorResponse, privateHeaders } from "@/lib/server/payment-http";
import { publicPaymentConfig } from "@/lib/server/payments";
import { readProof, submitProof } from "@/lib/server/upi-proof";
import { readOrderForm } from "@/lib/server/validation";

export async function POST(req: NextRequest) {
  try {
    if (!req.headers.get("x-velox-order") || req.headers.has("x-velox-admin"))
      throw new ApiError("Open your private order pass to upload a screenshot.", 401);
    const limited = await enforceRateLimit(req, "upi-proof", { limit: 12, windowMs: 60_000 });
    if (limited) return limited;
    const order = await authorizedPaymentOrder(req, req.nextUrl.searchParams.get("orderId"));
    if (publicPaymentConfig().provider !== "manual" || order.paymentStatus !== "pending" || order.orderStatus !== "queued"
      || order.razorpayOrderId || order.orderNumber.startsWith("VP-TEST-"))
      throw new ApiError("This order is not awaiting a manual payment.", 409);
    const proof = await submitProof(order, await readOrderForm(req));
    return NextResponse.json(proof, { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

// Keep image bytes out of order lists, public URLs, and customer pass responses.
export async function GET(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) throw new ApiError("Operator authorization required.", 401);
    const params = req.nextUrl.searchParams;
    const order = await authorizedPaymentOrder(req, params.get("orderId"));
    const proof = pendingProof(order);
    if (!proof || proof.version !== params.get("version"))
      throw new ApiError("Screenshot no longer available. Reopen the order to see the current details.", 409);
    return new NextResponse(await readProof(order.id, proof.version), {
      headers: { ...privateHeaders, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" },
    });
  } catch (error) { return paymentErrorResponse(error); }
}
