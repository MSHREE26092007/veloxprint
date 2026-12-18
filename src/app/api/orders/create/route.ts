import { NextRequest } from "next/server";
import { submitCheckout } from "@/lib/server/checkout";
import { enforceRateLimit } from "@/lib/server/guard";
import { readOrderForm, validateOrderForm } from "@/lib/server/validation";
import { apiError, json, presentOrder } from "@/lib/server/http";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "create-order", { limit: 10, windowMs: 600_000 });
    if (limited) return limited;
    const { retryKey, ...input } = await validateOrderForm(await readOrderForm(req));
    const { order, token, replay } = await submitCheckout(input, retryKey);
    return json({ ...presentOrder(order), accessToken: token }, replay ? 200 : 201);
  } catch (error) { return apiError(error); }
}

