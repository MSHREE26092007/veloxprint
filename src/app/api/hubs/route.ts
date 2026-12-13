import { NextRequest, NextResponse } from "next/server";
import { listHubs, setHubStatusDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";

const json = (d: unknown, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

export async function GET() { return json(await listHubs()); }

/** PATCH /api/hubs { id, store_status } — operator OPEN/BUSY/CLOSED toggle (operator-only in production). */
export async function PATCH(req: NextRequest) {
  if (!isOperatorAuthorized(req)) return json({ error: "Operator authorization required (x-velox-admin header)." }, 401);
  const { id, store_status } = await req.json().catch(() => ({}));
  if (!id || !["open", "busy", "closed"].includes(store_status)) return json({ error: "Bad request" }, 400);
  await setHubStatusDb(id, store_status);
  return json({ ok: true });
}
