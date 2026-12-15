import { NextRequest } from "next/server";
import { getOrderDb, purgeOrderDb, otpVerifiedDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { apiError, json, presentOrder, readJson } from "@/lib/server/http";

/** Retry deletion after verified collection; this endpoint never performs a handover. */
export async function POST(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    const key = body.orderId ?? body.orderNumber;
    if (typeof key !== "string") return json({ error: "orderId is required." }, 400);
    const order = await getOrderDb(key);
    if (!order) return json({ error: "Order not found." }, 404);
    if (order.orderStatus !== "collected" || !(await otpVerifiedDb(order.id)))
      return json({ error: "Complete handover with the customer's PIN before deleting documents." }, 409);
    await purgeOrderDb(order.id);
    const updated = await getOrderDb(order.id);
    return json({ ok: true, order: updated ? presentOrder(updated, true) : null });
  } catch (error) { return apiError(error); }
}

