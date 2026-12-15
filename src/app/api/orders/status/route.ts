import { NextRequest } from "next/server";
import { getOrderDb, setOrderStatusDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { apiError, json, presentOrder, readJson } from "@/lib/server/http";
import type { OrderStatus } from "@/types/print";

export async function PATCH(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    if (typeof body.orderId !== "string" || typeof body.status !== "string" || !["queued", "printing", "ready", "collected"].includes(body.status))
      return json({ error: "orderId and a valid status are required." }, 400);
    if (body.status === "collected") return json({ error: "Complete handover with the customer's PIN." }, 409);
    const order = await getOrderDb(body.orderId);
    if (!order) return json({ error: "Order not found." }, 404);
    await setOrderStatusDb(order.id, body.status as OrderStatus);
    const updated = await getOrderDb(order.id);
    return updated ? json(presentOrder(updated, true)) : json({ error: "Order not found." }, 404);
  } catch (error) { return apiError(error); }
}

