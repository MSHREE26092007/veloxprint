import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, verifyHandoverDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { normalizeOrderNumber } from "@/lib/customer";

/**
 * POST /api/orders/verify-handover  { orderId | orderNumber, code }
 *
 * The delivery/pickup OTP gate: the agent or counter enters the customer's
 * secret code; the server validates (lockout after 3 wrong tries), then
 * collects the order and purges its files. Operator-secret gated in production.
 */
export async function POST(req: NextRequest) {
  if (!isOperatorAuthorized(req))
    return NextResponse.json({ error: "Operator authorization required (x-velox-admin header)." }, { status: 401 });

  const body = await req.json().catch(() => null);
  const rawKey = body?.orderId ?? body?.orderNumber;
  const code = String(body?.code ?? "").replace(/\D/g, "");
  if (!rawKey || !/^\d{4}$/.test(code))
    return NextResponse.json({ error: "orderId/orderNumber and a 4-digit code required" }, { status: 400 });

  const order = await getOrderDb(String(rawKey)) ?? await getOrderDb(normalizeOrderNumber(String(rawKey)));
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  const verdict = await verifyHandoverDb(order.id, code);
  if (!verdict.ok) {
    return NextResponse.json(
      { ok: false, reason: verdict.reason, attemptsLeft: verdict.attemptsLeft, message: verdict.message },
      { status: verdict.reason === "wrong_code" ? 401 : 409 },
    );
  }
  return NextResponse.json({ ok: true, order: verdict.order ?? order }, { headers: { "Cache-Control": "no-store" } });
}
