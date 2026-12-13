# VeloxPrint — Instant On-Demand Printing

Mobile-first print ordering: upload documents → customise per file → pay via UPI → collect with a 4-digit PIN (or hyperlocal delivery). Operator dashboard with live queue, rate-card manager, hub status, and automatic file purge.

**Stack:** Next.js 16 App Router · TypeScript (strict) · Tailwind CSS 4 · Framer Motion · Lucide · `pdf-lib` + `pdfjs-dist` (client-side page count + page-1 thumbnails) · Supabase Postgres/Storage/Realtime with `@supabase/ssr` and RLS · UPI deep links.

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
# production: npm run build && npm start -- -p 3000
```

Runs immediately with a **built-in local backend** (SQLite at `data/velox.db` + disk uploads). Add Supabase env vars and the same UI switches to Postgres + private Storage with zero code changes — `src/lib/server/repository.ts` picks the mode per request.

## Current location

- Tap **Use my location** in Delivery & details. The browser asks permission once; the fix is cached (`velox_location`) and reused.
- With a fix, pickup hubs sort nearest-first, the nearest open hub auto-selects (unless you picked one manually), distances show on each hub card, and delivery gets your GPS coordinates to attach to the address.
- Geolocation needs **HTTPS or localhost** — on plain HTTP browsers block it; the app never hard-blocks ordering: denied/unavailable falls back to manual hub selection with a friendly message.
- Replace demo hub coordinates (`src/lib/server/db.ts` demoCoords, or Supabase `latitude`/`longitude` columns) with your real shop locations.

## Supabase setup (production mode)

1. Create a project, open **SQL Editor**, run [`supabase/migrations/001_schema.sql`](supabase/migrations/001_schema.sql). It creates `print_hubs`, `orders`, `order_items`, `rate_settings`, the private **`print-documents`** bucket, RLS policies, Realtime publication, and `purge_expired_order_files()`.
2. Enable **pg_cron** (Database → Extensions) and schedule the purge (statement at the bottom of the migration).
3. Copy `.env.example` → `.env.local`:
   ```
   NEXT_PUBLIC_SUPABASE_URL=…
   NEXT_PUBLIC_SUPABASE_ANON_KEY=…
   SUPABASE_SERVICE_ROLE_KEY=…      # server-only: uploads, purge, signed URLs
   ADMIN_SECRET=<long random string>  # shop terminal unlock secret
   NEXT_PUBLIC_UPI_ID=yourshop@okhdfc
   PAYMENTS_MODE=live               # only PSP webhook / operator can confirm
   PAYMENTS_WEBHOOK_SECRET=<shared secret sent as x-velox-webhook>
   ```
4. Restart and check **`/api/healthz`** — it reports `mode`, `productionReady`, and a `problems` list. Ship only when `productionReady: true`.
5. Uploads now go to the private bucket; the operator prints via 60-second signed URLs. Customers reach the site over your host's HTTPS domain (required for geolocation + UPI intents).

**Deploy:** `vercel.json` is included (Next.js, Mumbai region). Set the env vars above in Vercel → Settings → Environment Variables, deploy, then verify `/api/healthz`.

## Instagram link

Set `NEXT_PUBLIC_INSTAGRAM_HANDLE=yourshop` (or a full `NEXT_PUBLIC_INSTAGRAM_URL`) and the footer shows a **Follow @yourshop** link. No code change needed; leave it blank to hide the link.

## GitHub

This repo is initialised with a first commit. `data/` (SQLite orders + uploaded customer files) and `.env*` are ignored, so no customer data or secrets get pushed. To publish:

```bash
gh auth login                                   # once, on your machine
gh repo create veloxprint --private --source=. --remote=origin --push
```

Then connect the repo to Vercel for automatic deploys on every push.

## Architecture

```
src/
├── app/
│   ├── page.tsx                        # Customer Instant Print Builder
│   ├── order/[orderNumber]/page.tsx    # Pickup Pass + live status (server shell)
│   │   └── OrderClient.tsx             # Realtime client, QR, PIN, UPI step
│   ├── admin/queue/page.tsx            # Operator queue + rate manager
│   └── api/
│       ├── orders/create/route.ts      # multipart upload → number + PIN + server price
│       ├── orders/verify-upi/route.ts  # payment confirm / webhook entry point
│       ├── orders/status/route.ts      # operator queue transitions
│       ├── orders/purge/route.ts       # collected → Storage delete + is_file_purged
│       ├── orders/route.ts             # list / fetch one (by id or order number)
│       ├── files/[itemId]/route.ts     # signed URL (Supabase) or stream (local)
│       ├── hubs/route.ts               # hubs + OPEN/BUSY/CLOSED
│       └── rates/route.ts              # rate card read/write
├── lib/
│   ├── supabase/client.ts              # createBrowserClient (Realtime)
│   ├── supabase/server.ts              # createServerClient + service-role client
│   ├── server/repository.ts            # Supabase ⇄ local dual-mode data layer
│   ├── server/{db,orders}.ts           # local SQLite fallback
│   ├── pdfParser.ts                    # page count, range validation, pdfjs thumbnails
│   └── pricing.ts                      # deterministic bill engine (shared client+server)
└── types/print.ts                      # strict domain types (single source of truth)
```

**Security model**
- Prices are **recomputed server-side** in `createOrderDb`; client math is never trusted.
- Order numbers (`VLX-#####`) and 4-digit PINs are generated server-side.
- Uploads use the service-role client; the bucket is private, files are read via signed URLs.
- Payment confirmation: `PAYMENTS_MODE=live` rejects browser "I've paid" confirms. Only the PSP webhook (`x-velox-webhook` = `PAYMENTS_WEBHOOK_SECRET`) or the operator (`x-velox-admin` = `ADMIN_SECRET`, cash at counter) can mark an order paid. Wire your PSP's signature verification in `verify-upi/route.ts`.
- Operator APIs (`status`, `purge`, `rates` PUT, `hubs` PATCH) require `x-velox-admin` in production and **fail closed** if `ADMIN_SECRET` is unset. The Shop Queue shows a lock screen to enter it once. For multi-staff shops, upgrade to Supabase Auth + role claim.
- Purge is enforced in three places: handover (`/api/orders/purge`), on `collected` status, and the 15-minute pg_cron sweep.

## Verified end-to-end (local backend)

`POST /api/orders/create` → `VLX-14621`, PIN `3597`, total **₹78** (3 billable × 2 copies × ₹8 duplex colour + ₹30 spiral) — matches the engine exactly. Then `verify-upi` → `paid`, `status` → `printing` → `ready`, `purge` → `collected`, `is_file_purged: true`, file download **404**.

## Pricing (editable in the operator dashboard)

B&W ₹2 single / ₹1.50 duplex · Colour ₹10 single / ₹8 duplex · A3 ×2 · Glossy ₹25/page · Spiral ₹30 · Soft ₹50 · Lamination ₹20/sheet · Delivery ₹40 · GST toggle.

## Tests

```bash
npx vitest run   # pricing engine + page-range parser
```
