import "server-only";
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
