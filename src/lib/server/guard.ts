import "server-only";

/**
 * Production guards. Two kinds of callers:
 *  - the customer's browser (order create, read status, file download)
 *  - the operator terminal (status changes, purge, rates, hub status, file print)
 *
 * In local/demo mode there is no gate, so the shop can run end-to-end on one
 * machine. In production (Supabase configured) the operator APIs require a
 * shared secret: header `x-velox-admin` must match `ADMIN_SECRET`. The shop
 * terminal sets it once (screen-local storage) — see src/lib/api.ts.
 *
 * Fail-closed rule: if Supabase is configured but ADMIN_SECRET is unset, the
 * operator APIs refuse every request. A shipped site can never silently run
 * with an open operator terminal.
 */

export function isProductionMode(): boolean {
  return process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() !== "" && !!process.env.NEXT_PUBLIC_SUPABASE_URL
    && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

export function adminSecret(): string | null {
  const s = process.env.ADMIN_SECRET?.trim();
  return s ? s : null;
}

/** True when the request may use operator-only APIs. */
export function isOperatorAuthorized(req: { headers: { get(name: string): string | null } }): boolean {
  if (!isProductionMode()) return true; // local/dev: no gate, nothing to protect yet
  const secret = adminSecret();
  if (!secret) return false; // fail closed — refusing is safer than an open terminal
  return req.headers.get("x-velox-admin") === secret;
}

/** Webhook callers (PSP) authenticate with their own secret header. */
export function isWebhookAuthorized(req: { headers: { get(name: string): string | null } }): boolean {
  const secret = process.env.PAYMENTS_WEBHOOK_SECRET?.trim();
  if (!secret) return false;
  return req.headers.get("x-velox-webhook") === secret;
}

export function productionMisconfig(): string[] {
  const problems: string[] = [];
  if (!isProductionMode()) return problems;

  if (!adminSecret()) problems.push("ADMIN_SECRET is not set — set it (long random string) or the operator APIs stay locked.");
  if (!process.env.NEXT_PUBLIC_UPI_ID?.trim() || process.env.NEXT_PUBLIC_UPI_ID.includes("YOUR_"))
    problems.push("NEXT_PUBLIC_UPI_ID is not set to your merchant VPA — customers would pay a placeholder ID.");
  const live = process.env.PAYMENTS_MODE === "live";
  if (!live)
    problems.push("PAYMENTS_MODE should be 'live' so only the PSP webhook can confirm payments.");
  if (live && !process.env.PAYMENTS_WEBHOOK_SECRET?.trim())
    problems.push("PAYMENTS_MODE=live but PAYMENTS_WEBHOOK_SECRET is unset — the webhook can never confirm.");

  return problems;
}
