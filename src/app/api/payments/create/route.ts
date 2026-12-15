import { NextRequest, NextResponse } from "next/server";
import { createCheckout } from "@/lib/server/payments";
import { authorizedPaymentOrder, paymentErrorResponse, privateHeaders, readPaymentBody } from "@/lib/server/payment-http";
import { enforceRateLimit } from "@/lib/server/guard";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "payment-create", { limit: 10, windowMs: 60000 });
    if (limited) return limited;
    const body = await readPaymentBody(req);
    const order = await authorizedPaymentOrder(req, body.orderId);
    const checkout = await createCheckout(order);
    return NextResponse.json(checkout, { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

