import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getSupabaseConfig } from "@/lib/supabase/config";
import { consumeRateLimitDb, getOrderAccessHashDb } from "./repository";

type RequestHeaders = { headers: { get(name: string): string | null } };

export function isProductionMode(): boolean {
  return process.env.NODE_ENV === "production" || !!process.env.VERCEL || getSupabaseConfig().configured;
}

export function adminSecret(): string | null {
  const value = process.env.ADMIN_SECRET?.trim();
  return value && value.length >= 32 && !/^(change-me|your-|YOUR_|example)/.test(value) ? value : null;
}

export function secureEquals(a: string, b: string): boolean {
  return timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
}

/** Local storage still contains customer data: operator APIs always need a secret. */
export function isOperatorAuthorized(req: RequestHeaders): boolean {
  const secret = adminSecret();
  const provided = req.headers.get("x-velox-admin");
  return !!secret && !!provided && provided.length <= 512 && secureEquals(provided, secret);
}

export function newOrderAccess(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashOrderAccess(token) };
}

export function hashOrderAccess(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function isOrderAuthorized(req: RequestHeaders, orderId: string): Promise<boolean> {
  if (isOperatorAuthorized(req)) return true;
  const token = req.headers.get("x-velox-order");
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const expected = await getOrderAccessHashDb(orderId);
  return !!expected && secureEquals(hashOrderAccess(token), expected);
}

export function isCronAuthorized(req: RequestHeaders): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  return !!secret && secret.length >= 32 && secureEquals(req.headers.get("authorization") ?? "", "Bearer " + secret);
}

function rateLimitAddress(req: RequestHeaders): string {
  // Vercel overwrites its own header. Self-hosted headers are untrusted unless
  // the operator explicitly enables a proxy that replaces them at ingress.
  const raw = process.env.VERCEL === "1"
    ? req.headers.get("x-vercel-forwarded-for")
    : process.env.TRUST_PROXY_HEADERS === "true"
      ? req.headers.get("x-forwarded-for") ?? req.headers.get("x-real-ip")
      : null;
  const address = raw?.trim();
  // Require one address: an appended chain could retain a client-supplied prefix.
  if (!address || address.length > 64 || address.includes("%") || !isIP(address)) return "shared";
  // Equivalent IPv6 spellings must consume the same budget.
  return isIP(address) === 6 ? new URL(`http://[${address}]/`).hostname : address;
}

/** Shared database limits survive restarts and multiple server instances. */
export async function enforceRateLimit(req: RequestHeaders, bucket: string, options: { limit: number; windowMs: number }): Promise<NextResponse | null> {
  const key = createHash("sha256").update(bucket + ":" + rateLimitAddress(req)).digest("hex");
  const result = await consumeRateLimitDb(key, bucket, options.limit, options.windowMs);
  if (result.allowed) return null;
  return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, {
    status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(Math.max(1, Math.ceil(result.retryAfter))) },
  });
}

export function productionMisconfig(): string[] {
  const problems: string[] = [];
  const supabase = getSupabaseConfig();
  if (!adminSecret()) problems.push("Set ADMIN_SECRET to a unique random value of at least 32 characters.");
  if (isProductionMode() && process.env.VERCEL !== "1" && process.env.TRUST_PROXY_HEADERS !== "true")
    problems.push("Configure a reverse proxy that replaces client-IP headers and set TRUST_PROXY_HEADERS=true. Until then, request limits share one conservative bucket.");
  if (supabase.configured) {
    if (!supabase.url) problems.push("Set NEXT_PUBLIC_SUPABASE_URL.");
    if (!supabase.publicKey) problems.push("Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY).");
    if (!supabase.secretKey) problems.push("Set the server-only SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY).");
    if (!process.env.CRON_SECRET?.trim() || process.env.CRON_SECRET.trim().length < 32)
      problems.push("Set CRON_SECRET (at least 32 characters) and schedule /api/cron/purge.");
  } else if (process.env.VERCEL) {
    problems.push("Vercel requires Supabase database and private storage; local SQLite cannot persist on serverless hosting.");
  } else if (isProductionMode() && !process.env.VELOX_DATA_DIR) {
    problems.push("Set VELOX_DATA_DIR to a persistent directory for a self-hosted production server.");
  }
  if (isProductionMode() && !supabase.configured && process.env.VELOX_DATA_DIR && (!process.env.CRON_SECRET?.trim() || process.env.CRON_SECRET.trim().length < 32))
    problems.push("Set CRON_SECRET and schedule /api/cron/purge to retry file deletion on your self-hosted server.");
  return problems;
}

