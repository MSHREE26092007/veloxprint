import { connection } from "next/server";
import { enforceRateLimit } from "@/lib/server/guard";
import { apiError, json } from "@/lib/server/http";
import { readTestPass } from "@/lib/server/test-pass";
import { submitCheckout } from "@/lib/server/checkout";
import { readOrderForm, validateOrderForm } from "@/lib/server/validation";
import { getRatesDb } from "@/lib/server/repository";

export const maxDuration = 60;

export async function GET(req: Request) {
  await connection();
  try {
    const { shop, expires } = await readTestPass(req);
    return json({ name: shop.name, expires, rates: await getRatesDb() });
  } catch (error) { return apiError(error); }
}

export async function POST(req: Request) {
  try {
    const { shop, key, expires } = await readTestPass(req);
    const limited = await enforceRateLimit(req, "test-checkout", { limit: 12, windowMs: 600_000 });
    if (limited) return limited;
    const input = await validateOrderForm(await readOrderForm(req), shop.id);
    if (input.expectedTotalPaise === undefined || input.items.length !== 1 || !/\.pdf$/i.test(input.items[0].fileName))
      return json({ error: "Review the price for one PDF to place a private test order." }, 400);
    if (Date.now() >= expires) return json({ error: "Your test link expired. Create a new one in admin." }, 401);
    const { order, replay } = await submitCheckout({ ...input, operatorTest: true }, key);
    return json({ orderNumber: order.orderNumber, pickupPin: order.pickupPin, totalAmount: order.totalAmount,
      orderStatus: order.orderStatus }, replay ? 200 : 201);
  } catch (error) { return apiError(error); }
}
