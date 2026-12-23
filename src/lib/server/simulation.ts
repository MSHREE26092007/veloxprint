import "server-only";
import type { SignedTicket, TestTicket } from "@/lib/simulation";
import { randomBytes, createHmac } from "node:crypto";
import { adminSecret, secureEquals } from "./guard";
import { ApiError } from "./http";

function sign(payload: string) {
  const key = adminSecret();
  if (!key) throw new ApiError("Test mode unavailable.", 403);
  return createHmac("sha256", key).update("velox-simulation-v1:" + payload).digest("hex");
}

export function issueSimulation() {
  const expires = Date.now() + 60 * 60_000;
  const payload = "sim." + expires + "." + randomBytes(24).toString("hex");
  return { pass: payload + "." + sign(payload), expires };
}

export function checkSimulation(req: Request) {
  const pass = req.headers.get("x-velox-test") ?? "";
  const match = /^(sim\.(\d{13})\.[a-f0-9]{48})\.([a-f0-9]{64})$/.exec(pass);
  if (!match || !secureEquals(match[3], sign(match[1])) || Number(match[2]) <= Date.now())
    throw new ApiError("Open a fresh Test mode link from admin.", 401);
  return Number(match[2]);
}

// No order table, file storage or payment provider. Bind each step to this
// session and to the exact quote, proof and stage the server issued.
export function sealTicket(req: Request, ticket: TestTicket): SignedTicket {
  checkSimulation(req);
  return { ticket, signature: sign("ticket:" + req.headers.get("x-velox-test") + ":" + JSON.stringify(ticket)) };
}

export function readTicket(req: Request, value: unknown) {
  const { signature, ticket } = (value ?? {}) as Partial<SignedTicket>;
  if (!ticket || typeof signature !== "string" || !secureEquals(signature, sealTicket(req, ticket).signature))
    throw new ApiError("Reopen this test order from the original session.", 403);
  return ticket;
}

// Only the customer receives the PIN. The operator submits a guess at handover.
export function testPin(req: Request, id: string) {
  const digest = sign("pickup:" + req.headers.get("x-velox-test") + ":" + id);
  return String(1000 + parseInt(digest.slice(0, 8), 16) % 9000);
}
