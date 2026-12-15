import { NextRequest, NextResponse } from "next/server";
import { confirmPayment, getOrderDb } from "@/lib/server/repository";
import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { PaymentError } from "@/lib/server/payments";
import { paymentErrorResponse, privateHeaders, readPaymentBody } from "@/lib/server/payment-http";
import { presentOrder } from "@/lib/server/http";

/** The operator records cash or a UPI transfer they have independently checked. */
export async function POST(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) throw new PaymentError("Operator authorization required.", 401);
    const limited = await enforceRateLimit(req, "payment-manual", { limit: 30, windowMs: 60000 });
    if (limited) return limited;
    const body = await readPaymentBody(req);
    const key = body.orderId ?? body.orderNumber;
    if (typeof key !== "string" || !key || key.length > 80) throw new PaymentError("Order ID is required.");
    const order = await getOrderDb(key);
    if (!order) throw new PaymentError("Order not found.", 404);
    if (order.paymentStatus === "paid") return NextResponse.json(presentOrder(order, true), { headers: privateHeaders });
    const ref = body.paymentRef;
    if (ref !== undefined && (typeof ref !== "string" || ref.trim().length < 3 || ref.length > 100)) {
      throw new PaymentError("Payment reference must contain 3 to 100 characters.");
    }
    const updated = await confirmPayment(order.id, {
      paymentId: `manual:${order.id}:${typeof ref === "string" ? ref.trim() : "counter"}`, method: "manual",
    });
    return NextResponse.json(presentOrder(updated, true), { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

