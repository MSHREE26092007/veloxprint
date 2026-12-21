import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { adminSecret, secureEquals } from "./guard";
import { ApiError } from "./http";
import { listHubs } from "./repository";
import { allowsPrivateTest } from "@/lib/hubs";

async function closedShop(id: string) {
  const shop = (await listHubs(true)).find(h => h.id === id && allowsPrivateTest(h));
  if (!shop) throw new ApiError("Private tests require a hidden, closed shop.", 409);
  return shop;
}

function sign(payload: string) {
  const secret = adminSecret();
  if (!secret) throw new ApiError("Private testing is unavailable.", 403);
  return createHmac("sha256", secret).update("velox-private-v1:").update(payload).digest("hex");
}

export async function issueTestPass(id: string) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new ApiError("Choose a shop.");
  await closedShop(id);
  const expires = Date.now() + 15 * 60_000;
  const payload = [id, expires, randomBytes(24).toString("hex")].join(".");
  return { pass: payload + "." + sign(payload), expires };
}

export async function readTestPass(req: Request) {
  const value = req.headers.get("x-velox-test") ?? "";
  const match = /^([A-Za-z0-9_-]{1,100})\.(\d{13})\.([a-f0-9]{48})\.([a-f0-9]{64})$/.exec(value);
  if (!match || !secureEquals(match[4], sign(value.slice(0, -65))) || Number(match[2]) <= Date.now())
    throw new ApiError("Open a fresh private test link from the unlocked admin dashboard.", 401);
  const shop = await closedShop(match[1]);
  // The pass can commit only one order. A retry with the same PDF and options recovers it.
  return { shop, expires: Number(match[2]), key: sign("checkout:" + value) };
}
