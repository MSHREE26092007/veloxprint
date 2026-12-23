import { connection, NextRequest } from "next/server";
import { listHubs, saveHubDb, setHubStatusDb, type HubInput } from "@/lib/server/repository";
import { isSampleHub } from "@/lib/hubs";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { ApiError, apiError, json, readJson } from "@/lib/server/http";

function validStatus(value: unknown): value is HubInput["store_status"] {
  return value === "open" || value === "busy" || value === "closed";
}

function validateAvailability(shop: Pick<HubInput, "name" | "address" | "is_active" | "store_status">) {
  if (!shop.is_active && shop.store_status !== "closed")
    throw new ApiError("An inactive shop cannot take orders. Select Open or Busy to publish it.", 409);
  if (shop.is_active && (!shop.name.trim() || shop.address.trim().length < 5))
    throw new ApiError("Enter the shop name and full address before publishing.");
  if (process.env.NODE_ENV === "production" && shop.is_active && isSampleHub(shop))
    throw new ApiError("This sample name is hidden from customers. Enter your real shop name and address before activating it.");
}

// Use the same active-only query as GET for a published shop, after the write commits.
async function verifyAvailability(id: string, active: boolean, status: HubInput["store_status"]) {
  const stored = (await listHubs(!active)).find(h => h.id === id);
  if (!stored || stored.is_active !== active || stored.store_status !== status ||
      (active && process.env.NODE_ENV === "production" && isSampleHub(stored))) {
    throw new ApiError("Could not confirm the new availability in the shop listing. Refresh Rates & Shops and check the saved status.", 409);
  }
  return stored;
}

export async function GET(req: NextRequest) {
  await connection();
  try {
    const all = req.nextUrl.searchParams.get("all") === "1";
    if (all && !isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const hubs = await listHubs(all);
    return json(!all && process.env.NODE_ENV === "production" ? hubs.filter(h => !isSampleHub(h)) : hubs);
  } catch (error) { return apiError(error); }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    if (typeof body.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(body.id) ||
        !validStatus(body.store_status) || (body.is_active !== undefined && typeof body.is_active !== "boolean"))
      throw new ApiError("Choose a valid shop and availability.");
    const shop = (await listHubs(true)).find(h => h.id === body.id);
    if (!shop) throw new ApiError("Print hub not found", 404);
    // Older status shortcuts must never silently publish a private location.
    const active = body.is_active ?? shop.is_active;
    validateAvailability({ ...shop, is_active: active, store_status: body.store_status });
    await setHubStatusDb(shop, body.store_status, active);
    const hub = await verifyAvailability(shop.id, active, body.store_status);
    return json({ ok: true, hub });
  } catch (error) { return apiError(error); }
}

export async function PUT(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    if (typeof body.name !== "string" || !body.name.trim() || body.name.length > 120
      || typeof body.address !== "string" || body.address.trim().length < 5 || body.address.length > 500)
      throw new ApiError("Enter the real shop name and full address.");
    if (body.id !== undefined && (typeof body.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(body.id)))
      throw new ApiError("Invalid shop identifier.");
    const latitude = body.latitude ?? null, longitude = body.longitude ?? null;
    if ((latitude === null) !== (longitude === null)
      || (latitude !== null && (typeof latitude !== "number" || !Number.isFinite(latitude) || Math.abs(latitude) > 90))
      || (longitude !== null && (typeof longitude !== "number" || !Number.isFinite(longitude) || Math.abs(longitude) > 180)))
      throw new ApiError("Enter valid latitude and longitude together, or leave both blank.");
    if (typeof body.avg_wait_mins !== "number" || !Number.isInteger(body.avg_wait_mins) || body.avg_wait_mins < 0 || body.avg_wait_mins > 1440)
      throw new ApiError("Wait time must be between 0 and 1,440 minutes.");
    if (typeof body.is_active !== "boolean" || !validStatus(body.store_status))
      throw new ApiError("Choose shop availability and active status.");
    const input: HubInput = {
      id: body.id as string | undefined, name: body.name.trim(), address: body.address.trim(),
      latitude: latitude as number | null, longitude: longitude as number | null,
      avg_wait_mins: body.avg_wait_mins, is_active: body.is_active,
      store_status: body.store_status,
    };
    validateAvailability(input);
    const saved = await saveHubDb(input);
    return json(await verifyAvailability(saved.id, input.is_active, input.store_status));
  } catch (error) { return apiError(error); }
}

