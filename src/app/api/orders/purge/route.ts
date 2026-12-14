import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, purgeOrderDb, setOrderStatusDb, otpVerifiedDb } from "@/lib/server/repository";
import { isOperatorAuthorized, isProductionMode } from "@/lib/server/guard";

/**
 * POST /api/orders/purge  { orderId | orderNumber }
 * Handover: marks collected + permanently deletes files from Storage.
 * The same runs automatically 15 min after collection (pg_cron →
 * purge_expired_order_files(), and lazily on admin queue reads).
 * Operator-only in production. In production the handover must go through
 * /api/orders/verify-handover (customer OTP) first — this route refuses
 * unverified purges so files can't be collected without the customer's code.
 */
export async function POST(req: NextRequest) {
  if (!isOperatorAuthorized(req))
    return NextResponse.json({ error: "Operator authorization required (x-velox-admin header)." }, { status: 401 });
  const body = await req.json().catch(() => null);
  const key = body?.orderId ?? body?.orderNumber;
  if (!key) return NextResponse.json({ error: "orderId required" }, { status: 400 });

  const order = await getOrderDb(String(key));
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  if (isProductionMode() && !(await otpVerifiedDb(order.id))) {
    return NextResponse.json(
      { error: "Hand over with the customer's code first: POST /api/orders/verify-handover { orderId, code }." },
      { status: 403 },
    );
  }

  await setOrderStatusDb(order.id, "collected");
  await purgeOrderDb(order.id);
  const updated = await getOrderDb(order.id);
  return NextResponse.json({ ok: true, order: updated }, { headers: { "Cache-Control": "no-store" } });
}
