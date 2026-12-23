import { connection, NextRequest } from "next/server";
import { listHubs, saveHubDb, setHubStatusDb, type HubInput } from "@/lib/server/repository";
import { isSampleHub } from "@/lib/hubs";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { ApiError, apiError, json, readJson } from "@/lib/server/http";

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
    if (typeof body.id !== "string" || body.id.length > 100 || !["open", "busy", "closed"].includes(String(body.store_status)))
      throw new ApiError("Choose a valid shop and availability.");
    await setHubStatusDb(body.id, body.store_status as HubInput["store_status"]);
    return json({ ok: true });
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
    if (typeof body.is_active !== "boolean" || !["open", "busy", "closed"].includes(String(body.store_status)))
      throw new ApiError("Choose shop availability and active status.");
    const input: HubInput = {
      id: body.id as string | undefined, name: body.name.trim(), address: body.address.trim(),
      latitude: latitude as number | null, longitude: longitude as number | null,
      avg_wait_mins: body.avg_wait_mins, is_active: body.is_active,
      store_status: body.store_status as HubInput["store_status"],
    };
    if (process.env.NODE_ENV === "production" && input.is_active && isSampleHub(input)) {
      throw new ApiError("This sample name is hidden from customers. Enter your real shop name and address before activating it.");
    }
    const saved = await saveHubDb(input);
    if (saved.is_active && !(await listHubs()).some(h => h.id === saved.id && h.store_status === saved.store_status)) {
      throw new ApiError("Shop saved but missing from the active listing. Refresh Rates & Shops before retrying.", 409);
    }
    return json(saved);
  } catch (error) { return apiError(error); }
}

