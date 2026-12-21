import { NextRequest } from "next/server";
import { isCronAuthorized } from "@/lib/server/guard";
import { purgeExpiredFilesDb } from "@/lib/server/repository";
import { purgeUnlinkedProofs } from "@/lib/server/upi-proof";
import { apiError, json } from "@/lib/server/http";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    if (!isCronAuthorized(req)) return json({ error: "Cron authorization required." }, 401);
    const result = await purgeExpiredFilesDb();
    const failedProofs = await purgeUnlinkedProofs();
    const ok = !result.failed && !failedProofs;
    return json({ ok, purgedOrders: result.purged, failedOrders: result.failed, failedProofs }, ok ? 200 : 503);
  } catch (error) { return apiError(error); }
}
