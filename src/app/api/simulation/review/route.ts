import { enforceRateLimit, isOperatorAuthorized, secureEquals } from "@/lib/server/guard";
import { ApiError, apiError, json, readJson } from "@/lib/server/http";
import { checkSimulation, readTicket, sealTicket, testPin } from "@/lib/server/simulation";

export async function POST(req: Request) {
  try {
    if (!isOperatorAuthorized(req)) throw new ApiError("Unlock the terminal first.", 401);
    checkSimulation(req);
    const { order, action, verified, pin } = await readJson(req);
    const ticket = readTicket(req, order);
    if (action === "inspect") return json(sealTicket(req, ticket));
    if (action === "confirm" && ticket.stage === "review" && verified === true && ticket.imageHash && ticket.transactionId)
      return json(sealTicket(req, { ...ticket, stage: "paid" }));
    if (action === "print" && ticket.stage === "paid")
      return json(sealTicket(req, { ...ticket, stage: "printing" }));
    if (action === "ready" && ticket.stage === "printing")
      return json(sealTicket(req, { ...ticket, stage: "ready" }));
    if (action === "collect" && ticket.stage === "ready") {
      const limited = await enforceRateLimit(req, "simulation-pin", { limit: 30, windowMs: 600_000 });
      if (limited) return limited;
      if (typeof pin !== "string" || !secureEquals(testPin(req, ticket.orderNumber), pin))
        throw new ApiError("The test PIN does not match. Check the customer tab.");
      return json(sealTicket(req, { ...ticket, stage: "collected" }));
    }
    throw new ApiError("Complete the previous test step first.", 409);
  } catch (error) { return apiError(error); }
}
