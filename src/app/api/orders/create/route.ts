import { NextRequest } from "next/server";
import { createOrderDb } from "@/lib/server/repository";
import { enforceRateLimit, newOrderAccess } from "@/lib/server/guard";
import { readOrderForm, validateOrderForm } from "@/lib/server/validation";
import { apiError, json, presentOrder } from "@/lib/server/http";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const limited = await enforceRateLimit(req, "create-order", { limit: 10, windowMs: 600_000 });
    if (limited) return limited;
    const input = await validateOrderForm(await readOrderForm(req));
    const access = newOrderAccess();
    const order = await createOrderDb({ ...input, accessTokenHash: access.hash });
    return json({ ...presentOrder(order), accessToken: access.token }, 201);
  } catch (error) { return apiError(error); }
}

