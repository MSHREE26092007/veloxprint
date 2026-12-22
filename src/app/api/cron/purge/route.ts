import { NextRequest } from "next/server";
import { isCronAuthorized } from "@/lib/server/guard";
import { purgeExpiredFilesDb } from "@/lib/server/repository";
import { purgeUnlinkedProofs } from "@/lib/server/upi-proof";
import { apiError, json } from "@/lib/server/http";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    if (!isCronAuthorized(req)) return json({ error: "Cron authorization required." }, 401);
    const [documents, screenshots] = await Promise.allSettled([purgeExpiredFilesDb(), purgeUnlinkedProofs()]);
    const orders = documents.status === "fulfilled" ? documents.value : null;
    const failedProofs = screenshots.status === "fulfilled" ? screenshots.value : null;
    const ok = orders?.failed === 0 && failedProofs === 0;
    return json({
      ok, purgedOrders: orders?.purged ?? null, failedOrders: orders?.failed ?? null, failedProofs,
      documentSweepFailed: !orders, proofSweepFailed: failedProofs === null,
    }, ok ? 200 : 503);
  } catch (error) { return apiError(error); }
}
