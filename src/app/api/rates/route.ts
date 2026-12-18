import { connection, NextRequest } from "next/server";
import { mode, getRatesDb, saveRatesDb } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { ApiError, apiError, json, readJson } from "@/lib/server/http";
import { DEFAULT_RATES, type Rates } from "@/lib/pricing";

const FIELDS: (keyof Rates)[] = ["bwSingle", "bwDouble", "colorSingle", "colorDouble", "a3Multiplier",
  "glossyPerPage", "bindingSpiral", "bindingSoft", "laminationPerSheet", "deliveryFee", "gstPercent"];

export async function GET() {
  await connection();
  if (process.env.VERCEL_ENV === "preview" && mode === "local") return json(DEFAULT_RATES);
  try { return json(await getRatesDb()); } catch (error) { return apiError(error); }
}

export async function PUT(req: NextRequest) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal first." }, 401);
    const body = await readJson(req);
    const rates = {} as Rates;
    for (const key of FIELDS) {
      const value = body[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > (key === "gstPercent" ? 100 : key === "a3Multiplier" ? 9999.99 : 100_000))
        throw new ApiError("Enter a valid nonnegative value for " + key + ".");
      if (key === "a3Multiplier" && value <= 0) throw new ApiError("A3 multiplier must be greater than zero.");
      if (Math.abs(value * 100 - Math.round(value * 100)) > 0.000001)
        throw new ApiError("Rates can have at most two decimal places.");
      rates[key] = value;
    }
    await saveRatesDb(rates);
    return json(await getRatesDb());
  } catch (error) { return apiError(error); }
}

