import { getPublicSupabaseConfig, publicProjectRef } from "@/lib/supabase/public-config";
import { connection } from "next/server";
import { mode, checkBackendHealthDb } from "@/lib/server/repository";
import { adminSecret, productionMisconfig } from "@/lib/server/guard";
import { paymentConfigurationProblems, publicPaymentConfig } from "@/lib/server/payments";
import { json } from "@/lib/server/http";

/** Readiness checks query the actual database schema and private storage bucket. */
export async function GET() {
  await connection();
  const backend = await checkBackendHealthDb();
  const payments = publicPaymentConfig();
  const problems = [...productionMisconfig(), ...backend.problems, ...paymentConfigurationProblems()];
  if (process.env.NODE_ENV !== "production")
    problems.push("This is a development server. Run a production build before launch.");
  if (payments.provider === "razorpay" && payments.testMode)
    problems.push("Razorpay test mode is enabled. Use live credentials before accepting real payments.");
  return json({
    supabaseProjectRef: mode === "supabase" ? publicProjectRef(getPublicSupabaseConfig().url) : null,
    ok: backend.ok, mode, adminConfigured: !!adminSecret(),
    productionReady: backend.ok && problems.length === 0 && (mode === "supabase" || (!!process.env.VELOX_DATA_DIR && !process.env.VERCEL)),
    paymentsMode: payments.provider === "manual" ? "manual" : payments.testMode ? "test" : "live",
    payments, problems, time: new Date().toISOString(),
  }, backend.ok ? 200 : 503);
}

