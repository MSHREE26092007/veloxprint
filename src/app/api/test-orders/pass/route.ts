import { isOperatorAuthorized, enforceRateLimit } from "@/lib/server/guard";
import { apiError, json, readJson } from "@/lib/server/http";
import { issueTestPass } from "@/lib/server/test-pass";

export async function POST(req: Request) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const limited = await enforceRateLimit(req, "test-link", { limit: 20, windowMs: 600_000 });
    if (limited) return limited;
    const { hubId } = await readJson(req);
    if (typeof hubId !== "string") return json({ error: "Choose a shop." }, 400);
    return json(await issueTestPass(hubId));
  } catch (error) { return apiError(error); }
}
