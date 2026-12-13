/**
 * GET /api/healthz — deployment probe + production config check.
 * Public on purpose (no secrets in the response): operators use it to confirm
 * the right mode is live before sending customers to the site.
 *   mode:            "local" (SQLite demo) | "supabase" (production)
 *   productionReady: Supabase set + ADMIN_SECRET set + real UPI VPA
 *   problems:        human-readable fixes when not ready
 */
import { NextResponse } from "next/server";
import { mode } from "@/lib/server/repository";
import { productionMisconfig } from "@/lib/server/guard";

export async function GET() {
  const problems = productionMisconfig();
  const body = {
    ok: true,
    mode,
    productionReady: mode === "supabase" && problems.length === 0,
    paymentsMode: process.env.PAYMENTS_MODE === "live" ? "live" : "demo",
    problems,
    time: new Date().toISOString(),
  };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
