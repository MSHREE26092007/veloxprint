import { enforceRateLimit, isOperatorAuthorized } from "@/lib/server/guard";
import { apiError, json } from "@/lib/server/http";
import { issueSimulation } from "@/lib/server/simulation";

export async function POST(req: Request) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the terminal first." }, 401);
    const limited = await enforceRateLimit(req, "simulation-pass", { limit: 30, windowMs: 600_000 });
    if (limited) return limited;
    const admin = process.env.ADMIN_SITE_URL?.trim();
    const customer = process.env.NEXT_PUBLIC_CUSTOMER_SITE_URL?.trim();
    const customerOrigin = admin && customer && req.headers.get("origin") === new URL(admin).origin
      ? new URL(customer).origin : null;
    return json({ ...issueSimulation(), customerOrigin });
  } catch (error) { return apiError(error); }
}
