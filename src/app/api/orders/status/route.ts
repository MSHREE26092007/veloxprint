import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, setOrderStatusDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import type { OrderStatus } from "@/types/print";

const VALID: OrderStatus[] = ["queued", "printing", "ready", "collected"];

/** PATCH /api/orders/status — operator advances the queue (admin-secret gated in production). */
export async function PATCH(req: NextRequest) {
  if (!isOperatorAuthorized(req))
    return NextResponse.json({ error: "Operator authorization required (x-velox-admin header)." }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body?.orderId || !VALID.includes(body?.status))
    return NextResponse.json({ error: "orderId and a valid status required" }, { status: 400 });

  const order = await getOrderDb(String(body.orderId));
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
  if (body.status !== "queued" && order.paymentStatus !== "paid")
    return NextResponse.json({ error: "Order must be paid before queueing" }, { status: 409 });

  await setOrderStatusDb(order.id, body.status);
  const updated = await getOrderDb(order.id);
  return NextResponse.json(updated, { headers: { "Cache-Control": "no-store" } });
}
