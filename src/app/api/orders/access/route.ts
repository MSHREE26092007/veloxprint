import { NextRequest } from "next/server";
import { recoverOrderAccessDb } from "@/lib/server/repository";
import { enforceRateLimit, newOrderAccess } from "@/lib/server/guard";
import { normalizeOrderNumber, normalizePhone } from "@/lib/customer";
import { apiError, json, presentOrder, readJson } from "@/lib/server/http";

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "recover-order", { limit: 10, windowMs: 900_000 });
    if (limited) return limited;
    const body = await readJson(req);
    if (typeof body.orderNumber !== "string" || typeof body.phone !== "string" || typeof body.pin !== "string")
      return json({ error: "Order number, phone number and 4-digit PIN are required." }, 400);
    const number = normalizeOrderNumber(body.orderNumber);
    const phone = normalizePhone(body.phone);
    if (!/^(VP-\d{4,12}|VLX-\d{5,12})$/.test(number) || !/^\d{10}$/.test(phone) || !/^\d{4}$/.test(body.pin))
      return json({ error: "Enter the order number, 10-digit phone and 4-digit PIN." }, 400);
    const access = newOrderAccess();
    const order = await recoverOrderAccessDb(number, phone, body.pin, access.hash);
    if (!order) return json({ error: "The details do not match, or recovery is temporarily locked. Check your pass and try again later." }, 401);
    return json({ ...presentOrder(order), accessToken: access.token });
  } catch (error) { return apiError(error); }
}
