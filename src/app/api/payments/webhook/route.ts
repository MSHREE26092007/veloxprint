import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/server/payments";
import { paymentErrorResponse, privateHeaders, readPaymentText } from "@/lib/server/payment-http";

export async function POST(req: NextRequest) {
  try {
    const rawBody = await readPaymentText(req, 128 * 1024);
    const result = await processPaymentWebhook(rawBody, req.headers.get("x-razorpay-signature"), req.headers.get("x-razorpay-event-id"));
    return NextResponse.json(result, { headers: privateHeaders });
  } catch (error) { return paymentErrorResponse(error); }
}

