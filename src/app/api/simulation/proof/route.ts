import { createHash } from "node:crypto";
import { enforceRateLimit } from "@/lib/server/guard";
import { ApiError, apiError } from "@/lib/server/http";
import { checkSimulation, readTicket, sealTicket } from "@/lib/server/simulation";
import { cleanScreenshot } from "@/lib/server/upi-proof";
import { readOrderForm } from "@/lib/server/validation";
import { upiTransactionId } from "@/lib/upi-proof";

export async function POST(req: Request) {
  try {
    checkSimulation(req);
    const limited = await enforceRateLimit(req, "simulation-proof", { limit: 30, windowMs: 600_000 });
    if (limited) return limited;
    const form = await readOrderForm(req);
    const signed = form.get("order");
    if (typeof signed !== "string" || signed.length > 4096) throw new ApiError("Select a test order.");
    let order: unknown;
    try { order = JSON.parse(signed); } catch { throw new ApiError("Invalid test order."); }
    const ticket = readTicket(req, order);
    if (ticket.stage !== "pending") throw new ApiError("Proof already submitted.", 409);
    const transactionId = upiTransactionId(form.get("transactionId"));
    if (!transactionId || form.getAll("transactionId").length !== 1)
      throw new ApiError("Enter a fictional transaction ID using 6–64 letters, numbers, hyphens or underscores.");
    if (form.getAll("screenshot").length !== 1) throw new ApiError("Select one screenshot.");
    const bytes = await cleanScreenshot(form.get("screenshot"));
    if (bytes.length > 4 * 1024 * 1024) throw new ApiError("Try a smaller test screenshot.", 413);
    const imageHash = createHash("sha256").update(bytes).digest("hex");
    const review = sealTicket(req, { ...ticket, transactionId, imageHash, stage: "review" });
    // The cleaned image goes straight back to the tab. Only ASCII metadata goes in the header.
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "X-Test-Order": Buffer.from(JSON.stringify(review)).toString("base64"),
    } });
  } catch (error) { return apiError(error); }
}
