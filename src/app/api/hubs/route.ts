import { connection, NextRequest } from "next/server";
import { mode, listHubs, saveHubDb, setHubStatusDb, type HubInput } from "@/lib/server/repository";
import { isDemoHub, isHubStatus } from "@/lib/hub-availability";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { ApiError, apiError, json, readJson } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  await connection();
  try {
    const all = req.nextUrl.searchParams.get("all") === "1";
    if (all && !isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    if (!all && process.env.VERCEL_ENV === "preview" && mode === "local") return json([]);
    return json(await listHubs(all));
  } catch (error) { return apiError(error); }
}

export async function PATCH(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    if (typeof body.id !== "string" || !/^([A-Za-z0-9_-]{1,100})$/.test(body.id) || !isHubStatus(body.store_status))
      throw new ApiError("Choose a valid shop and availability.");
    if (process.env.NODE_ENV === "production" && body.store_status !== "closed") {
      const shop = (await listHubs(true)).find(h => h.id === body.id);
      if (!shop) throw new ApiError("Print hub not found", 404);
      if (isDemoHub(shop)) throw new ApiError("Replace the example shop name and address before opening.");
    }
    await setHubStatusDb(body.id, body.store_status);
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
    if (typeof body.is_active !== "boolean" || !isHubStatus(body.store_status))
      throw new ApiError("Choose shop availability and active status.");
    const input: HubInput = {
      id: body.id as string | undefined, name: body.name.trim(), address: body.address.trim(),
      latitude: latitude as number | null, longitude: longitude as number | null,
      avg_wait_mins: body.avg_wait_mins, is_active: body.is_active,
      store_status: body.store_status,
    };
    if (process.env.NODE_ENV === "production" && input.is_active && isDemoHub(input))
      throw new ApiError("Replace the example shop name and address before activating this location.");
    return json(await saveHubDb(input));
  } catch (error) { return apiError(error); }
}

