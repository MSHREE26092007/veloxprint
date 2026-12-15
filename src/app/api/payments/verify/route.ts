import { NextRequest, NextResponse } from "next/server";
import { PaymentError, verifyCheckout } from "@/lib/server/payments";
import { authorizedPaymentOrder, paymentErrorResponse, privateHeaders, readPaymentBody } from "@/lib/server/payment-http";
import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { presentOrder } from "@/lib/server/http";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "payment-verify", { limit: 30, windowMs: 60000 });
    if (limited) return limited;
    const body = await readPaymentBody(req);
    const order = await authorizedPaymentOrder(req, body.orderId);
    if (typeof body.razorpay_order_id !== "string" || typeof body.razorpay_payment_id !== "string" || typeof body.razorpay_signature !== "string") {
      throw new PaymentError("Payment details are required.");
    }
    const updated = await verifyCheckout(order, {
      razorpay_order_id: body.razorpay_order_id, razorpay_payment_id: body.razorpay_payment_id, razorpay_signature: body.razorpay_signature,
    });
    return NextResponse.json(presentOrder(updated, isOperatorAuthorized(req)), { status: updated.paymentStatus === "paid" ? 200 : 202, headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

