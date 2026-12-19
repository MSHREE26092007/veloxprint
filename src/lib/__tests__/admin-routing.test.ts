import { describe, expect, it } from "vitest";
import { getRedirectUrl, unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { createAdminRedirects } from "../admin-routing";

const admin = "https://velox-print-admin.vercel.app";
const customer = "https://velox-print-shop.vercel.app";

async function route(url: string, enabled = true) {
  return unstable_getResponseFromNextConfig({
    url,
    headers: { host: new URL(url).host },
    nextConfig: { redirects: () => createAdminRedirects(enabled ? admin : undefined, customer) },
  });
}

describe("separate admin and customer origins", () => {
  it("opens the protected queue at the admin site's root without a redirect loop", async () => {
    const response = await route(`${admin}/`);
    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${admin}/admin/queue`);
    expect(getRedirectUrl(await route(`${admin}/admin/queue`))).toBeNull();
  });

  it("moves old customer-site admin links to the admin origin, preserving their query", async () => {
    const response = await route(`${customer}/admin/queue?status=pending`);
    expect(response.status).toBe(307);
    expect(getRedirectUrl(response)).toBe(`${admin}/admin/queue?status=pending`);
    expect(getRedirectUrl(await route(`${customer}/admin`))).toBe(`${admin}/admin/queue`);
  });

  it.each(["/payment", "/track", "/help", "/estimate", "/order/VP-123456"])("keeps customer page %s on the storefront", async path => {
    expect(getRedirectUrl(await route(`${admin}${path}`))).toBe(`${customer}${path}`);
    expect(getRedirectUrl(await route(`${customer}${path}`))).toBeNull();
  });

  it("leaves both origins' API requests and static assets on their original origin", async () => {
    for (const origin of [admin, customer]) {
      for (const path of ["/api/orders", "/api/orders/verify-upi", "/payments/shree-m-upi.png", "/_next/static/app.js"]) {
        expect(getRedirectUrl(await route(`${origin}${path}`))).toBeNull();
      }
    }
    expect(getRedirectUrl(await route(`${customer}/`))).toBeNull();
  });

  it("matches the admin hostname exactly, including literal dots", async () => {
    expect(getRedirectUrl(await route("https://velox-print-adminXvercelYapp/admin/queue")))
      .toBe(`${admin}/admin/queue`);
  });

  it("leaves local and preview routing unchanged when no separate admin site is configured", async () => {
    expect(getRedirectUrl(await route("http://localhost:3100/admin/queue", false))).toBeNull();
    expect(getRedirectUrl(await route("http://localhost:3100/", false))).toBeNull();
  });

  it.each(["javascript:alert(1)", "https://user:password@example.com", "https://example.com/admin", "https://example.com?next=/admin"])
    ("rejects malformed admin configuration %s", value => {
      expect(() => createAdminRedirects(value, customer)).toThrow();
    });

  it("rejects matching admin and storefront origins", () => {
    expect(() => createAdminRedirects(customer, customer)).toThrow("must be different");
  });
});
