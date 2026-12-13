import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, markPaidDb } from "@/lib/server/repository";
import { isOperatorAuthorized, isWebhookAuthorized } from "@/lib/server/guard";

/**
 * POST /api/orders/verify-upi  { orderId | orderNumber, paymentRef? }
 *
 * Two authorized callers, never the customer's browser click alone:
 *  - PSP webhook (header x-velox-webhook = PAYMENTS_WEBHOOK_SECRET) — the
 *    production path when PAYMENTS_MODE=live.
 *  - Shop operator (header x-velox-admin = ADMIN_SECRET) — cash at counter.
 * Demo/local mode keeps the old click-to-confirm so the shop can test offline.
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const key = body?.orderId ?? body?.orderNumber;
  if (!key) return NextResponse.json({ error: "orderId required" }, { status: 400 });

  const order = await getOrderDb(String(key));
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (order.paymentStatus === "paid") return NextResponse.json(order, { headers: { "Cache-Control": "no-store" } });

  const live = process.env.PAYMENTS_MODE === "live";
  const viaWebhook = isWebhookAuthorized(req);
  const viaOperator = isOperatorAuthorized(req);

  if (live && !viaWebhook && !viaOperator) {
    return NextResponse.json(
      { error: "Payment is confirmed by the payment provider's webhook (or the shop counter). Complete your UPI payment and wait — status updates automatically." },
      { status: 403 },
    );
  }
  if (!live && !viaOperator && process.env.NODE_ENV === "production" && process.env.NEXT_PUBLIC_SUPABASE_URL) {
    // Production-shaped deploy without live payments flag: still refuse a bare browser click.
    return NextResponse.json({ error: "Confirmation requires operator authorization." }, { status: 401 });
  }

  await markPaidDb(order.id, body?.paymentRef ?? `UPI-${Date.now().toString(36).toUpperCase()}`);
  const updated = await getOrderDb(order.id);
  return NextResponse.json(updated, { headers: { "Cache-Control": "no-store" } });
}
