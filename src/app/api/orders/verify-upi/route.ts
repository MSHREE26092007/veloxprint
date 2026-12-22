import { NextRequest, NextResponse } from "next/server";
import { confirmPayment, getOrderDb } from "@/lib/server/repository";
import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { PaymentError } from "@/lib/server/payments";
import { paymentErrorResponse, privateHeaders, readPaymentBody } from "@/lib/server/payment-http";
import { pendingProof, upiTransactionId } from "@/lib/upi-proof";
import { discardProof } from "@/lib/server/upi-proof";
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
    if (order.paymentStatus === "paid" && body.proofVersion !== undefined)
      throw new PaymentError("Payment has already been recorded. Reopen the order to check the confirmed reference.", 409);
    if (order.paymentStatus === "paid") return NextResponse.json(presentOrder(order, true), { headers: privateHeaders });
    const ref = body.paymentRef;
    if (ref !== undefined && (typeof ref !== "string" || ref.trim().length < 3 || ref.length > 100)) {
      throw new PaymentError("Payment reference must contain 3 to 100 characters.");
    }
    const proof = pendingProof(order);
    if (body.proofVersion !== proof?.version)
      throw new PaymentError("Payment details changed. Reopen the order and review the latest proof.", 409);
    const receipt = typeof ref === "string" ? ref.trim() : "counter";
    const upi = /^UPI:/i.test(receipt);
    if (upi && order.razorpayOrderId)
      throw new PaymentError("Online checkout is linked to this order. Check its status before recording a transfer.", 409);
    // A standalone bank transfer may carry a short or punctuated bank reference.
    const bankRef = receipt.slice(4).trim();
    const transactionId = upi ? (proof ? upiTransactionId(bankRef) : bankRef.toUpperCase()) : null;
    if (upi && (!transactionId || bankRef.length < 3 || bankRef.length > 95))
      throw new PaymentError("Check the UPI or bank reference and try again.");
    if (proof && transactionId !== proof.transactionId && !/^CASH(?:-COUNTER|:.*)$/.test(receipt))
      throw new PaymentError("The transaction ID must match the submitted proof. Ask the customer to replace incorrect details.", 409);
    // The unique payment_id index prevents a newly verified UPI transfer
    // from paying for two orders. Counter receipts remain order-specific.
    const updated = await confirmPayment(order.id, {
      paymentId: transactionId ? `UPI:${transactionId}` : `manual:${order.id}:${receipt}`,
      method: "manual", expectedRef: order.paymentRef,
    });
    if (proof) await discardProof(order.id, proof.version);
    return NextResponse.json(presentOrder(updated, true), { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

