import { randomInt, randomUUID } from "node:crypto";
import { connection } from "next/server";
import { enforceRateLimit } from "@/lib/server/guard";
import { apiError, json, ApiError, verifyReviewedTotal } from "@/lib/server/http";
import { checkSimulation } from "@/lib/server/simulation";
import { readOrderForm, validateOrderForm } from "@/lib/server/validation";
import { getRatesDb } from "@/lib/server/repository";
import { computeBill } from "@/lib/pricing";

export async function GET(req: Request) {
  await connection();
  try {
    const expires = checkSimulation(req);
    return json({ name: "Test mode", simulation: true, expires, rates: await getRatesDb() });
  } catch (error) { return apiError(error); }
}

export async function POST(req: Request) {
  try {
    checkSimulation(req);
    const limited = await enforceRateLimit(req, "simulation", { limit: 30, windowMs: 600_000 });
    if (limited) return limited;
    // Only the validated settings survive inspection. Never call checkout or storage.
    const { items, expectedTotalPaise } = await validateOrderForm(await readOrderForm(req), "simulation");
    if (items.length !== 1 || !/\.pdf$/i.test(items[0].fileName) || expectedTotalPaise === undefined)
      throw new ApiError("Review the price for one PDF.");
    const rates = await getRatesDb();
    const bill = computeBill(items, "pickup", rates.gstPercent > 0, rates);
    verifyReviewedTotal(bill.total, expectedTotalPaise);
    checkSimulation(req);
    const { billablePages, copies, paperType, colorMode, sides, binding } = items[0];
    return json({ orderNumber: "SIM-" + randomUUID().slice(0, 8), pickupPin: String(randomInt(1000, 10000)),
      total: bill.total, summary: [billablePages + " pages × " + copies, paperType, colorMode, sides, binding].join(" · "),
      orderStatus: "Paid (simulated)" });
  } catch (error) { return apiError(error); }
}
