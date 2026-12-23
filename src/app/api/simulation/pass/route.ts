import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { apiError, json } from "@/lib/server/http";
import { issueSimulation } from "@/lib/server/simulation";

export async function POST(req: Request) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the terminal first." }, 401);
    const limited = await enforceRateLimit(req, "simulation-pass", { limit: 30, windowMs: 600_000 });
    return limited ?? json(issueSimulation());
  } catch (error) { return apiError(error); }
}
