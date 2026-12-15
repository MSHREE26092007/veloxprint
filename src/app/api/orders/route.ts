import { NextRequest } from "next/server";
import { getOrderDb, listOrdersDb, lookupOrdersDb } from "@/lib/server/repository";
import { isOperatorAuthorized, isOrderAuthorized, enforceRateLimit } from "@/lib/server/guard";
import { normalizeOrderNumber, normalizePhone } from "@/lib/customer";
import { apiError, json, presentOrder } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  try {
    const operator = isOperatorAuthorized(req);
    const key = req.nextUrl.searchParams.get("id") ?? req.nextUrl.searchParams.get("number");
    if (key) {
      if (key.length > 100) return json({ error: "Invalid order identifier." }, 400);
      if (!operator && !req.headers.get("x-velox-order")) return json({ error: "Open your saved order pass or recover it using your order number, phone and PIN." }, 401);
      const order = await getOrderDb(/^[a-f\d]{8}-[a-f\d-]{27}$/i.test(key) ? key.toLowerCase() : normalizeOrderNumber(key));
      if (!operator && (!order || !(await isOrderAuthorized(req, order.id))))
        return json({ error: "Order access expired or is invalid. Recover your order pass." }, 401);
      if (!order) return json({ error: "Order not found." }, 404);
      const safe = presentOrder(order, operator);
      return json(req.nextUrl.searchParams.has("number") ? [safe] : safe);
    }
    if (!operator) return json({ error: "Unlock the shop terminal to view the queue." }, 401);
    const limited = await enforceRateLimit(req, "operator-list", { limit: 120, windowMs: 60_000 });
    if (limited) return limited;
    const phone = req.nextUrl.searchParams.get("phone");
    if (phone) {
      const digits = normalizePhone(phone);
      if (!/^\d{10}$/.test(digits)) return json({ error: "Enter a valid 10-digit phone number." }, 400);
      return json((await lookupOrdersDb({ phone: digits })).map(order => presentOrder(order, true)));
    }
    return json((await listOrdersDb()).map(order => presentOrder(order, true)));
  } catch (error) { return apiError(error); }
}

