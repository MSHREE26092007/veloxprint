import type { NextConfig } from "next";

type RedirectRules = Awaited<ReturnType<NonNullable<NextConfig["redirects"]>>>;

function siteOrigin(value: string, variable: string): URL {
  let url: URL;
  try { url = new URL(value.trim()); }
  catch { throw new Error(`${variable} must be an absolute site URL.`); }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:"))
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${variable} must be an HTTPS site origin without credentials, a path, or query parameters.`);
  }
  return url;
}

/** Host redirects separate the storefront and admin UI; API authorization stays server-side. */
export function createAdminRedirects(adminSiteUrl?: string, customerSiteUrl?: string): RedirectRules {
  if (!adminSiteUrl?.trim()) return [];
  const admin = siteOrigin(adminSiteUrl, "ADMIN_SITE_URL");
  const customer = customerSiteUrl?.trim() ? siteOrigin(customerSiteUrl, "NEXT_PUBLIC_CUSTOMER_SITE_URL") : null;
  if (customer?.origin === admin.origin) throw new Error("Admin and customer site origins must be different.");
  const adminHost = { type: "host" as const, value: admin.hostname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") };
  const rules: RedirectRules = [
    { source: "/", has: [adminHost], destination: `${admin.origin}/admin/queue`, permanent: false },
    { source: "/admin", destination: `${admin.origin}/admin/queue`, permanent: false },
    { source: "/admin/:path*", missing: [adminHost], destination: `${admin.origin}/admin/:path*`, permanent: false },
  ];
  if (customer) {
    for (const source of ["/payment", "/track", "/help", "/estimate", "/order/:path*"]) {
      rules.push({ source, has: [adminHost], destination: `${customer.origin}${source}`, permanent: false });
    }
  }
  return rules;
}
