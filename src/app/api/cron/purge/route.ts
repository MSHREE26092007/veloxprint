import { NextRequest } from "next/server";
import { isCronAuthorized } from "@/lib/server/guard";
import { purgeExpiredFilesDb } from "@/lib/server/repository";
import { apiError, json } from "@/lib/server/http";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    if (!isCronAuthorized(req)) return json({ error: "Cron authorization required." }, 401);
    const result = await purgeExpiredFilesDb();
    return json({ ok: result.failed === 0, purgedOrders: result.purged, failedOrders: result.failed }, result.failed ? 503 : 200);
  } catch (error) { return apiError(error); }
}
