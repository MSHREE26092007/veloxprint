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
    if (typeof ref !== "string" || ref.length > 100 || /[\u0000-\u001f\u007f]/.test(ref))
      throw new PaymentError("Select cash or enter a valid transfer reference.");
    const receipt = ref.trim();
    const cash = receipt === "CASH-COUNTER" || /^CASH:.+/.test(receipt);
    // The unique payment_id index must cover the same bank transfer across all
    // orders. Cash, in contrast, can have the same label at every handover.
    const transfer = receipt.replace(/^UPI:/i, "").replace(/[\s-]+/g, "").toUpperCase();
    if (!cash && !/^[A-Z0-9._/]{3,95}$/.test(transfer))
      throw new PaymentError("Enter the transaction ID from the receiving bank or UPI app.");
    const paymentId = cash ? `manual:${order.id}:${receipt}` : `UPI:${transfer}`;
    const updated = await confirmPayment(order.id, { paymentId, method: "manual" });
    return NextResponse.json(presentOrder(updated, true), { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

