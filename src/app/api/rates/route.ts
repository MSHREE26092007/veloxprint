import { NextRequest, NextResponse } from "next/server";
import { getRatesDb, saveRatesDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";

const json = (d: unknown, s = 200) => NextResponse.json(d, { status: s, headers: { "Cache-Control": "no-store" } });

export async function GET() { return json(await getRatesDb()); }

/** PUT /api/rates — rate-card manager (operator-only in production). */
export async function PUT(req: NextRequest) {
  if (!isOperatorAuthorized(req)) return json({ error: "Operator authorization required (x-velox-admin header)." }, 401);
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "Bad request" }, 400);
  const cur = await getRatesDb();
  const num = (v: unknown, fb: number) => (typeof v === "number" && isFinite(v) && v >= 0 ? v : fb);
  await saveRatesDb({
    bwSingle: num(body.bwSingle, cur.bwSingle), bwDouble: num(body.bwDouble, cur.bwDouble),
    colorSingle: num(body.colorSingle, cur.colorSingle), colorDouble: num(body.colorDouble, cur.colorDouble),
    a3Multiplier: num(body.a3Multiplier, cur.a3Multiplier), glossyPerPage: num(body.glossyPerPage, cur.glossyPerPage),
    bindingSpiral: num(body.bindingSpiral, cur.bindingSpiral), bindingSoft: num(body.bindingSoft, cur.bindingSoft),
    laminationPerSheet: num(body.laminationPerSheet, cur.laminationPerSheet),
    deliveryFee: num(body.deliveryFee, cur.deliveryFee), gstPercent: num(body.gstPercent, cur.gstPercent),
  });
  return json(await getRatesDb());
}
