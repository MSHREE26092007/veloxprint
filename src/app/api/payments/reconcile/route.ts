import { NextRequest, NextResponse } from "next/server";
import { reconcilePayment } from "@/lib/server/payments";
import { authorizedPaymentOrder, paymentErrorResponse, privateHeaders, readPaymentBody } from "@/lib/server/payment-http";
import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { presentOrder } from "@/lib/server/http";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "payment-reconcile", { limit: 30, windowMs: 60000 });
    if (limited) return limited;
    const body = await readPaymentBody(req);
    const order = await authorizedPaymentOrder(req, body.orderId);
    const updated = await reconcilePayment(order);
    return NextResponse.json(presentOrder(updated, isOperatorAuthorized(req)), { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

