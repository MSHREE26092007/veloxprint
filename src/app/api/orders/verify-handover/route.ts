import { NextRequest } from "next/server";
import { getOrderDb, verifyHandoverDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { normalizeOrderNumber } from "@/lib/customer";
import { apiError, json, presentOrder, readJson } from "@/lib/server/http";

export async function POST(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    const key = body.orderId ?? body.orderNumber;
    if (typeof key !== "string" || typeof body.code !== "string" || !/^\d{4}$/.test(body.code))
      return json({ error: "Order number and a 4-digit code are required." }, 400);
    const order = await getOrderDb(/^[a-f\d]{8}-[a-f\d-]{27}$/i.test(key) ? key.toLowerCase() : normalizeOrderNumber(key));
    if (!order) return json({ error: "Order not found." }, 404);
    const verdict = await verifyHandoverDb(order.id, body.code);
    if (!verdict.ok) return json({
      ok: false, reason: verdict.reason, attemptsLeft: verdict.attemptsLeft, message: verdict.message,
    }, verdict.reason === "wrong_code" ? 401 : 409);
    return json({ ok: true, order: presentOrder(verdict.order ?? order, true) });
  } catch (error) { return apiError(error); }
}

