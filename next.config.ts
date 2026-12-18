import type { NextConfig } from "next";
import { createAdminRedirects } from "./src/lib/admin-routing";

const nextConfig: NextConfig = {
  ...(process.env.CODEX_PREVIEW_HOST
    ? { allowedDevOrigins: [process.env.CODEX_PREVIEW_HOST], devIndicators: false }
    : {}),
  cacheComponents: true,
  partialPrefetching: true,
  redirects() {
    return createAdminRedirects(process.env.ADMIN_SITE_URL, process.env.NEXT_PUBLIC_CUSTOMER_SITE_URL);
  },
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "same-origin" },
      { key: "Permissions-Policy", value: "geolocation=(self), camera=(), microphone=()" },
    ] }, { source: "/admin/:path*", headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
    ] }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

