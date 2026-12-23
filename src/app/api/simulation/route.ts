import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { enforceRateLimit } from "@/lib/server/guard";
import { apiError, json, ApiError, verifyReviewedTotal } from "@/lib/server/http";
import { checkSimulation, sealTicket, testPin } from "@/lib/server/simulation";
import { readOrderForm, validateOrderForm } from "@/lib/server/validation";
import { getRatesDb } from "@/lib/server/repository";
import { computeBill } from "@/lib/pricing";

export async function GET(req: Request) {
  await connection();
  try {
    const expires = checkSimulation(req);
    const admin = process.env.ADMIN_SITE_URL?.trim();
    const customer = process.env.NEXT_PUBLIC_CUSTOMER_SITE_URL?.trim();
    const adminOrigin = admin && customer ? new URL(admin).origin : null;
    return json({ name: "Test mode", simulation: true, expires, adminOrigin, rates: await getRatesDb() });
  } catch (error) { return apiError(error); }
}

export async function POST(req: Request) {
  try {
    checkSimulation(req);
    const limited = await enforceRateLimit(req, "simulation", { limit: 30, windowMs: 600_000 });
    if (limited) return limited;
    // Only the validated settings survive inspection. Never call checkout or storage.
    const form = await readOrderForm(req);
    const fulfillment = form.get("fulfillment") ?? "pickup";
    form.delete("fulfillment");
    if (fulfillment !== "pickup" && fulfillment !== "delivery") throw new ApiError("Choose pickup or delivery.");
    const { items, expectedTotalPaise } = await validateOrderForm(form, "simulation");
    if (items.length !== 1 || !/\.pdf$/i.test(items[0].fileName) || expectedTotalPaise === undefined)
      throw new ApiError("Review the price for one PDF.");
    const rates = await getRatesDb();
    const bill = computeBill(items, fulfillment, rates.gstPercent > 0, rates);
    verifyReviewedTotal(bill.total, expectedTotalPaise);
    const { billablePages, copies, paperType, colorMode, sides, binding, orientation } = items[0];
    const orderNumber = "SIM-" + randomUUID().slice(0, 8);
    const summary = [billablePages + " pages × " + copies, paperType, colorMode, sides, binding, orientation].join(" · ");
    const order = sealTicket(req, { orderNumber, total: bill.total, fulfillment, summary, stage: "pending" });
    return json({ ...order, pickupPin: testPin(req, orderNumber) });
  } catch (error) { return apiError(error); }
}
