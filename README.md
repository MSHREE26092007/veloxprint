# VeloxPrint

Mobile-first print ordering with a customer pickup pass, private document uploads, verified payment, and an operator queue.

Choose files → select print options and a shop → review the bill → submit → verify payment → print → mark ready → verify the customer's PIN → collect and delete documents.

## Before taking orders

1. Unlock **VeloxPrint Admin → Orders & print approvals** with the operator key. Open **Launch checks**. If no real shop is available, use **Set up a shop** or edit a location under **Rates & shops**.
2. Enter the real shop name, full address and estimated wait. Coordinates are optional. Keep it closed until staff have confirmed the rate card, delivery coverage, tax, payment recipient and support contact. Deactivate the three sample locations. Production hides them and refuses orders for them.
3. When staff can fulfill orders, select **Open for live orders** on the saved shop in [VeloxPrint Admin](https://velox-print-admin.vercel.app/admin/queue#open-shop). The terminal verifies the public listing without the operator key. To change the address or availability, choose **Edit details**, then select **Open** or **Busy** under **Shop availability** and select **Save hub**. Both options publish the location and accept orders. **Closed** keeps the shop visible and pauses orders. **Inactive** hides the shop and closes it.
4. Choose **Recheck**. Read any reported problems and check that the customer site lists the right location. The health endpoint can return HTTP 200 with `productionReady: false` if storage works but configuration is incomplete.
5. Before advertising the service, complete a controlled acceptance order with a non-sensitive document. Check the bill, verify the payment against the actual receipt, open the file, approve printing, verify the PIN and confirm physical deletion in storage. Verify scheduled cleanup and support arrangements separately.

If no shop can accept orders, the storefront pauses new uploads and standalone UPI instructions. Existing passes remain available through **Track my order**. A visible tab rechecks shop availability every 30 seconds, on focus and on request. The paused screen retains an in-progress draft while the order page stays open.

## Run locally

Use Node.js 24 LTS and npm. The build includes the three Fontsource variable fonts from the lockfile and can run without contacting Google Fonts.

~~~bash
npm ci
npm run setup
npm run dev
~~~

Open http://localhost:3000. The setup command creates a private operator key in the ignored .env.local file. Open /admin/queue directly to unlock **VeloxPrint Admin** with that key; the customer navigation does not link to administration. Keep the key private.

Local development uses SQLite at data/xerox.db and files in data/uploads. Example shops are seeded only for development. Real production shop details can be entered under **Rates & shops → Shop details & locations**.

There are no fake customer payment confirmations. The default payment mode accepts counter payments; only the unlocked operator terminal can confirm receipt. Set a real merchant VPA to additionally display manual UPI instructions.

## Customer features

- **Estimate print cost** (`/estimate`) compares single and double-sided printing for one document. It uses the current checkout rate card, includes finishing, delivery and GST, and requires no uploads or personal data. Customers can copy an estimate while ordering is paused. Checkout confirms the final amount.
- **Chime when ready** is an optional sound on an open order pass. Enabling it plays a test tone. A shop update to ready plays a two-note chime. The preview cannot trigger an alert. The device must allow audio and keep the tab running.
- **Download receipt (PDF)** is available on a paid pass before and after collection. The browser uses the stored line items and paid total, with delivery and applicable tax shown together for deliveries. The receipt excludes document names, PINs, names, contact details, addresses and payment references. Tax invoices are handled separately by the shop.
- Upload **PDF, PNG or JPEG**; export Word and other documents to PDF first.
- Up to **20 files**, **4 MB combined**, **2,000 PDF pages per file**, and **100 copies** per file. The combined request cap leaves room for multipart metadata within the hosting function's request limit.
- Images must be **8 megapixels or smaller**. Server inspection also enforces a shared 32 MiB decoded-work budget, limited PDF structural streams, and parser depth/work limits. Very complex files may need splitting or re-exporting. Animated PNGs and uncommon structural PDF compression are rejected with a useful error; inspection does not rasterize PDF page or image content.
- The server reads the actual file, counts PDF pages, validates page ranges and print options, and recomputes every charge. Client-provided page counts and prices are ignored.
- Choose B&W/colour, single/double sided, paper, orientation, copies, page selections and finishing.
- Pickup and delivery both require an active shop that is not closed. Delivery captures the address; the shop arranges delivery.
- Location permission is optional. HTTPS or localhost is required for browser location, and manual shop selection remains available. Attaching coordinates to a delivery requires a separate opt-in.
- **Review order** shows the shop, delivery address, contact details, print specifications, finishing, GST and total before files leave the browser. The server rejects a changed total with HTTP 409 and asks for a new review.
- **Track my order → Remove saved data** clears customer passes, contact details, shop preference and cached location for the current browser origin. Save the order numbers and PINs first. The shop retains its records. **Help → Privacy & files** explains document handling and cleanup limits.
- Save a private pass with order number, QR code and four-digit PIN. Recent orders are available on the same device.
- Recover a pass on another device using **order number + phone number + PIN**. Recovery rotates the access credential, so older saved sessions must recover again.
- **View order journey** opens the pass after checkout. It shows placement, payment, printing, readiness and PIN handover from the order record. Shop updates end any preview in progress.
- **Help → How it works** (`/help#journey`) lets customers preview pickup and delivery without ordering. Select a step or play the tour. With reduced motion, use the step buttons. The scooter illustrates delivery in the tour. There is no courier location feed.
- Share an order summary through WhatsApp without including the pickup PIN, phone, delivery address or coordinates. The pass opens the configured shop chat when `NEXT_PUBLIC_SHOP_WHATSAPP` is set and the WhatsApp share picker otherwise. The customer chooses whether to send the message.

Keep the pickup PIN private. It is both a recovery credential and a handover code. A phone number alone does not reveal orders.

## Shop operations

The operator enters ADMIN_SECRET to unlock the terminal. It is held for the current browser session and sent in an authorization header, never in a URL.

Production uses a separate admin address: https://velox-print-admin.vercel.app. The customer site is https://velox-print-shop.vercel.app, with its UPI page at /payment. The admin site opens the protected queue and has its own navigation, order details, payment-confirmation dialog and shop settings. On Vercel, the project owner can retrieve the operator key from **Project Settings → Environment Variables → ADMIN_SECRET**. Never publish it in a link or customer-facing page.

For each order, independently verify receipt in the bank/UPI account, click **Confirm payment**, enter its reference and acknowledge payment received in full. Cash payments have a separate option. The order then waits for **Approve to print**, which advances it from queued to printing. Mark it ready when printing is complete, and use the customer's PIN for handover. Confirming payment alone does not approve printing.

The queue supports:

- Viewing uploaded print specifications and delivery addresses.
- Searching all order history by order number or customer phone, beyond the recent queue.
- Downloading private documents for printing, using authenticated downloads or short-lived Storage URLs.
- Confirming cash or independently verified manual UPI payments.
- Filtering orders by awaiting payment, awaiting approval, printing, ready or history; advancing paid orders from **queued → printing → ready**.
- Completing handover only after the customer supplies the correct four-digit PIN.
- Seeing confirmed deletion, or retrying a deletion that remains pending.
- Editing the rate card, GST percentage, shop names, addresses, coordinates, wait times, availability and active status.

The operator applies the displayed print specifications in the printer dialog. The application does not silently send jobs to a physical printer or dispatch a delivery service.

Operator API responses omit the customer's PIN and internal storage paths. Three incorrect handover codes trigger a 15-minute lockout. Recovery has its own five-attempt lockout.

## Private Test mode

Leave the shop closed. In the unlocked admin queue, select **Start Test mode** and click **Open test customer dashboard** directly. Keep both tabs open in the same browser. Use the one-hour link privately. When testing with separate domains, the customer tab needs the original admin tab as its opener.

1. Upload a non-sensitive PDF or use the sample. Select print options and pickup or delivery, then **Place test order**.
2. Choose **Use sample proof** or enter a fictional UPI transaction ID and attach a test PNG or JPEG up to 4 MB. Select **Submit test payment proof**. Never transfer money.
3. In the Test mode panel choose **Test UPI proofs** → **Review test UPI proof**. Compare the ID, screenshot and amount, check the simulation box and confirm.
4. Approve test printing, mark ready or send the test delivery, and enter the customer's test PIN to finish.

The simulation uses the rate card, discards the PDF after validation, and re-encodes the image without storing it. The queue and proof are held in the two tabs. The operator must authorize every status change. No production order, sale, payment, printer job or dispatch is created. Closing or refreshing admin, locking the terminal, ending the test or renewing clears the admin queue. A previously issued link expires after one hour and cannot connect to the new queue. The separate 15-minute hidden-shop flow still uses the private order queue.

For local split-site testing after a standard local build, run `E2E_SPLIT_SITES=1 npm run test:e2e -- simulation.browser`. This uses local loopback hosts and the isolated test database.

## Payments

### Counter payment and manual UPI

~~~dotenv
PAYMENTS_PROVIDER=manual
NEXT_PUBLIC_UPI_ID=
NEXT_PUBLIC_UPI_PAYEE_NAME=
NEXT_PUBLIC_UPI_QR_IMAGE=
~~~

A blank UPI ID hides direct UPI options. With real recipient details configured, customers can visit **/payment** before creating an order to view the QR, copy the UPI ID or open a UPI app. That page has no order bill and leaves the amount for the payer to enter after agreeing it with the shop. The payment dialog on an order pass shows its exact server-calculated bill and includes that amount and order number in the app link.

The supplied image is stored unchanged at public/payments/shree-m-upi.png. To display it, set NEXT_PUBLIC_UPI_ID=shreem4495@nyes, NEXT_PUBLIC_UPI_PAYEE_NAME=SHREE M and NEXT_PUBLIC_UPI_QR_IMAGE=/payments/shree-m-upi.png. Its QR contains that recipient and no fixed amount, so customers scanning it must enter the displayed bill themselves. If these recipient details change, the app stops displaying this fixed-recipient image. Other optional QR images must be PNG, JPEG or WebP files directly under public/payments, with a matching /payments/ filename in the setting. Leaving the image setting blank generates a QR from the configured recipient and, for an order, its amount.

In manual mode, customers can select **Paid by UPI? Send proof** at checkout or under **Payment options** on a saved pass. A transaction ID or UTR and one PNG or JPEG screenshot (up to 4 MB and 16 megapixels) are required. Customers may replace a pending submission. The queue’s **UPI proofs** filter shows pending submissions. Choose **Review UPI proof** and compare the exact credit, payee and ID against the receiving account. If details are wrong, leave the payment pending and ask the customer to replace the proof.

The server re-encodes screenshots without metadata and keeps them separate from printable files in private storage. Only an authenticated operator can fetch an image. For pending orders, the existing nullable `payment_ref` stores a tagged proof version and transaction ID. The client never sets a payment status. Confirmation checks the version, writes the confirmed reference and uses the unique payment ID index to prevent reuse of newly confirmed UPI IDs. Spaces, dashes and letter case are ignored, so retyping a used reference differently is still rejected. Older order-scoped manual references are unchanged. Screenshots are removed on replacement or confirmation. The protected purge job retries unlinked files after 24 hours and leaves active pending proofs in place. No database migration or new environment variable is required.

Once the first proof has been submitted, keep the proof-aware confirmation API and purge job deployed together. For a UI rollback, revert only the UI changes and retain the server routes. A full rollback to a pre-proof build loses the version checks, shared UPI transaction IDs and screenshot cleanup. Pause confirmations during such a recovery until these routes are restored.

The shop must independently check the bank/UPI transaction before confirming payment in the unlocked operator terminal. Scanning the QR, opening an app or copying the UPI ID never marks an order paid. Direct UPI instructions appear only in manual mode; Razorpay mode uses the methods enabled for the merchant's Checkout account. Counter payment remains available in either mode.

### Verified Razorpay Checkout

~~~dotenv
PAYMENTS_PROVIDER=razorpay
PAYMENTS_MODE=test
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
~~~

Use an isolated staging deployment/database and matching test credentials first. All five Razorpay settings above are required for the online payment option. In the merchant dashboard:

1. Generate test API keys, set PAYMENTS_MODE=test, and copy the matching rzp_test_ key ID and its API key secret into the server environment.
2. Enable automatic payment capture. This application checks for captured payments; it does not call the manual-capture API.
3. In **Test mode**, add the public HTTPS URL https://YOUR_STAGING_DOMAIN/api/payments/webhook. It must be reachable without a deployment login. Select **payment.captured** and **order.paid**, enable the webhook, and provide an alert email for delivery failures.
4. Choose a separate random webhook secret of at least 16 characters and put the exact same value in the webhook configuration and RAZORPAY_WEBHOOK_SECRET. This is separate from RAZORPAY_KEY_SECRET. Deploy the settings, complete a provider test payment, and verify both the app's paid status and successful webhook delivery. Also check **Check payment status** after closing Checkout before its callback finishes.
5. For real payments, complete the merchant account's live activation, set PAYMENTS_MODE=live with the matching rzp_live_ API key pair, and configure a **Live-mode** webhook for https://YOUR_DOMAIN/api/payments/webhook with its matching secret and the same events. Confirm live automatic capture, then redeploy.
6. Create a fresh order and verify the live payment/capture flow and merchant settlement details before accepting customer orders. Test-mode transactions do not move real money, and test provider order IDs cannot be reused with live keys. Keep staging orders out of the production shop queue.

See Razorpay's [Standard Checkout integration steps](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps/) and [webhook setup instructions](https://razorpay.com/docs/webhooks/setup-edit-payments/) for the provider dashboard settings.

The server creates a provider order from the saved INR amount in paise. It verifies Checkout and webhook HMAC signatures, then retrieves provider records and requires matching order, amount, INR currency, fully paid order and captured payment. Authorized-only, partial, mismatched or refunded payments cannot satisfy the confirmation checks.

Provider-order binding, payment IDs and webhook events are stored atomically. Replayed callbacks do not regress print status. A **Check payment status** action recovers missed browser callbacks. Reconciliation checks every returned payment attempt, ignores fully refunded attempts, and requires one matching retained capture. Conflicting captures or partially refunded payments require shop review before confirmation.

Endpoint reference:

| Route | Purpose |
| --- | --- |
| GET /api/payments/config | Public payment options, with no secrets |
| POST /api/payments/create | Create or reuse Checkout for an authorized order |
| POST /api/payments/verify | Verify Checkout signature and captured payment |
| POST /api/payments/reconcile | Recover a missed callback |
| POST /api/payments/webhook | Signed provider event processing |
| POST /api/orders/verify-upi | Operator-only manual payment confirmation |

Razorpay account approval, supported payment methods, live credentials and merchant settlement are controlled by the payment provider. The online flow supports INR orders of at least ₹1; smaller totals use operator confirmation. Automated provider tests in this repository use simulated responses; they do not certify an owner's live account. The health endpoint checks payment configuration, not the validity of credentials against Razorpay or live webhook delivery.

Refunds are handled in the merchant dashboard. The app rejects an already-refunded payment during confirmation, but it does not initiate refunds or automatically change a previously paid order when a later refund occurs.

## Production deployment on Vercel

### 1. Database and private storage

Create or choose the correct Supabase project.

For a **new database**, run all migrations in filename order using Supabase SQL Editor with database-owner privileges:

1. supabase/migrations/001_schema.sql
2. supabase/migrations/20261215034643_secure_orders_and_payments.sql
3. supabase/migrations/20261215042628_fair_document_cleanup_retries.sql
4. supabase/migrations/20261215051926_pin_updated_at_search_path.sql
5. supabase/migrations/20261221093000_private_test_orders.sql

For an **existing VeloxPrint database**, run only migrations not already applied. The security migration preserves existing orders and documents, adds private-order access and atomic mutation functions, and removes policies that incorrectly treated every authenticated Supabase user as staff. The cleanup migration adds a retry timestamp and advances the schema version to 3 so repeatedly failing orders cannot monopolize the cleanup batch.

The final migration fixes the timestamp trigger's search path without changing schema version 3. Before exposing a new production database, deactivate the three seeded sample shops and set their status to closed. Create an actual shop and confirm its prices before enabling customer orders.

The print-documents bucket is created by the first migration and must remain private. Privileged database operations use a server-only service-role client. Browser clients have no direct read access to orders, items, payment events or request-limit records. The new cleanup flow does not require enabling pg_cron; it uses the authenticated HTTP job described below.

Existing orders can be recovered through their original number, phone and PIN. Never rerun only the original migration after applying the security migration, because it includes obsolete policies.

### 2. Hosting environment

Copy the variable names from .env.example into the hosting dashboard:

| Variable | Needed for |
| --- | --- |
| NEXT_PUBLIC_SUPABASE_URL | Supabase project URL |
| NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY | Project's public client key; NEXT_PUBLIC_SUPABASE_ANON_KEY is also supported |
| SUPABASE_SECRET_KEY | Server-only database and Storage operations; SUPABASE_SERVICE_ROLE_KEY is also supported |
| ADMIN_SECRET | Random operator key, minimum 32 characters |
| CRON_SECRET | Random cleanup key, minimum 32 characters |
| ADMIN_SITE_URL | Optional separate admin origin; production uses https://velox-print-admin.vercel.app |
| NEXT_PUBLIC_CUSTOMER_SITE_URL | Customer origin for the admin's storefront link and host redirects |
| PAYMENTS_PROVIDER | manual or razorpay |
| PAYMENTS_MODE | test or live when Razorpay is used |
| RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET | Razorpay Checkout |
| RAZORPAY_WEBHOOK_SECRET | Signed Razorpay events |
| NEXT_PUBLIC_UPI_ID | Optional manually verified merchant UPI |
| NEXT_PUBLIC_UPI_PAYEE_NAME | Public recipient name shown with manual UPI instructions |
| NEXT_PUBLIC_UPI_QR_IMAGE | Optional /payments/ image path; blank generates a QR from the configured recipient |
| NEXT_PUBLIC_SHOP_WHATSAPP | Optional real customer-support number |
| NEXT_PUBLIC_INSTAGRAM_HANDLE or NEXT_PUBLIC_INSTAGRAM_URL | Optional shop profile link |

The native Vercel Supabase integration supplies the URL, publishable key and server secret automatically when you connect the database to this Vercel project. Use credentials from the same Supabase project. A nonblank publishable or secret key takes priority over its legacy anon or service-role alternative; whitespace-only values are ignored. Set these variables before building, and redeploy after changing them because Next.js embeds public variables at build time.

Never put the Supabase secret key, service role key or payment secrets in NEXT_PUBLIC_ variables, Git, screenshots or frontend code.

Partial Supabase configuration fails closed. The app refuses to use SQLite on Vercel, where local files cannot provide persistent multi-instance storage.

Add both site domains to the same Vercel project and set the two site URL settings before building. Host-based Next.js redirects send the admin origin's root to /admin/queue, old storefront admin links to the admin origin, and customer pages back to the storefront. API requests remain on their original origin and retain the existing operator authorization checks. Leave ADMIN_SITE_URL unset in local/isolated preview builds to keep /admin/queue on the same local host. These redirects are compiled at build time, so clearing the setting only when launching an already-built test server is insufficient.

### 3. Real shops and prices

Deploy, unlock /admin/queue, and replace/deactivate the demo hubs. Enter the actual shop name, address and coordinates, confirm the rate card and configure any GST before sharing the site.

### 4. Physical file deletion

Collection immediately blocks new document downloads through the application and attempts Storage/file deletion. Previously issued Storage URLs expire after 60 seconds; if physical deletion fails, an already issued URL may remain usable until it expires. A failed deletion remains pending rather than being reported as successful.

vercel.json includes a **daily 03:00 UTC** retry job at /api/cron/purge. Vercel sends CRON_SECRET as the Bearer authorization token. Each run retries up to 100 collected orders with pending files, prioritizing never-attempted and least-recently-attempted orders. Every document is attempted independently; persistent failures do not block later documents or monopolize later batches. The response reports purgedOrders and failedOrders, and returns HTTP 503 if a deletion remains unsuccessful. The terminal also exposes a retry action, including for older collected orders.

For more frequent retries, change the cron schedule to a frequency supported by the hosting plan. The old SQL-only purge and its known pg_cron schedule are disabled by the migration: deleting Storage metadata directly is not physical file deletion.

Use a **never-versioned** print-documents bucket. The health check rejects reported ENABLED and SUSPENDED versioning because both retain old object versions; suspending versioning is not sufficient. Older Storage responses may omit this metadata, so verify the setting in the dashboard as well. After successful cleanup, original documents are removed from that bucket or local upload directory. Order metadata remains available for receipts. The application does not erase external backup copies.

When an order response is interrupted, keep the review open and choose **Retry checkout**. The same draft uses the same private retry key and order ID. A matching committed order returns its original pass without creating another job. The original access must still be valid. Changing the document or order details with the same key fails. The key lives only in the current review, so after a reload or a new review, check with staff before reordering. Keep request bodies out of logs. They contain private documents and the retry key. Older API clients without a retry key or reviewed total retain their original behavior.

If an order-creation response is lost and the database cannot confirm whether it committed, uploaded files are intentionally retained to avoid deleting a valid order's documents. These ambiguous attempts require operator reconciliation in the database and Storage. Automated orphan deletion is not implemented; a safe version needs a durable upload ledger and a transaction fence against delayed creation. A missing response alone is not evidence that a file can be deleted.

### 5. Readiness and live acceptance

Open /api/healthz. It checks the actual database schema, Storage bucket privacy, shop availability, and required configuration. It reports productionReady:false for incomplete setup, sample production shops, test-only Razorpay configuration or unavailable storage.

A green health response is a configuration/database check. Before taking real orders, also verify a deployed test upload, payment, authenticated printing, PIN handover and actual deletion. The site needs HTTPS for location and UPI/browser capabilities. Document deletion follows verified handover. Uncollected orders have no automatic expiration. Establish and communicate a retention and cancellation process for abandoned orders before launch.

## Self-hosted production

Use the same application on a single persistent server with:

~~~dotenv
VELOX_DATA_DIR=/absolute/path/on/persistent/disk
ADMIN_SECRET=
CRON_SECRET=
PAYMENTS_PROVIDER=manual
TRUST_PROXY_HEADERS=true
~~~

Run npm run build and npm start behind an HTTPS reverse proxy. Before enabling TRUST_PROXY_HEADERS, configure the proxy to replace X-Forwarded-For with one verified client IP (not append a chain), and prevent clients from reaching Next.js directly. By default forwarded headers are ignored and requests share a conservative rate-limit bucket. Vercel uses its own verified header automatically. Missing or malformed trusted addresses also use the shared bucket. Back up and permission the persistent data directory appropriately. Schedule authenticated GET requests to /api/cron/purge for deletion retries.

New production databases do not seed demo shops. Create the real hub in the unlocked dashboard.

SQLite is suitable only for a single shared persistent filesystem. Use Supabase for serverless or multi-instance deployment.

## Pricing rules

Print rates are per selected document page, multiplied by copies. Duplex selects the configured duplex rate. Spiral and soft binding are charged **per copy**; lamination is charged per selected page and copy.

Each document total rounds to paise before it is stored. The bill sums those same rounded document totals, applies configured GST to the subtotal, and adds the configured delivery fee. Clients cannot opt out of configured GST.

Example with default rates: three colour duplex pages × two copies × ₹8 = ₹48; two spiral bindings × ₹30 = ₹60; total **₹108**.

A decimal-rate regression is covered: two separate one-page A3 files priced at ₹1.01 × 1.5 each become ₹1.52 + ₹1.52 = **₹3.04**, consistently in both storage backends and Checkout.

## Verification

~~~bash
npm run check          # ESLint, generated Next route types, TypeScript and Vitest
npm run build          # optimized Next.js production build
npx playwright install --with-deps chromium
npm run test:e2e       # real HTTP workflow plus desktop/mobile browser journeys
~~~

Unit and integration coverage includes:

- Real PDF parsing, upload limits, print option/range validation and server price derivation.
- Customer capability boundaries, recovery, operator authorization and persistent request limits.
- SQLite transactions, rollback, payment uniqueness/replay, PIN lockouts and deletion failures.
- All SQL migrations running in an isolated PostgreSQL-compatible WASM runtime, including restricted RPC privileges and cleanup retry ordering.
- Razorpay signature, amount, currency, capture, refund, binding and replay checks.
- Complete local production-server order/payment/printing/handover/deletion flow.

Browser tests start a dedicated local production server on port 3100, with isolated .e2e-data and test-only secrets. They do not connect to a live Supabase project or payment account. If using an existing Chromium, set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to its executable.

GitHub Actions runs the checks, production build and browser suite on pull requests and pushes to main.

## Implementation notes

- Next.js 16 App Router, TypeScript, Tailwind CSS, React, Framer Motion.
- Local SQLite or Supabase Postgres and private Storage behind one repository layer.
- No client-side privileges for order data. Every customer order request carries its random capability; every operator request carries the shop key.
- A rate limit is a durable database operation, not an in-memory counter that resets per server instance.
- PDF.js worker files are copied from the installed dependency during install/build to prevent worker/version mismatches.
- The server's bounded PDF inspection is tested against the pinned pdf-lib 1.17.1 tokenizer. Review its parser boundaries and run the compressed/malformed-document regressions before upgrading that dependency.
- Error responses avoid returning credentials, database internals or file storage paths.


## Private PDF test while the shop is closed

Keep the real shop inactive and closed. Unlock the queue at `/admin/queue`, choose **Create 15-minute test link** and **Open customer test page**. The configured customer site opens `/test-order` in a separate tab. Keep the link private. Anyone with it can submit one test until it expires. The page removes the pass from the address bar and keeps it in memory. After a reload, generate a new link. Check the queue before repeating an interrupted checkout.

Choose one non-sensitive PDF up to 4 MB, review the regular pickup price and place a ₹0 order. The private storage bucket and queue are real. No payment is collected. The test is tagged with `VP-TEST-` and a zero-value payment flag solely to enter the existing approval workflow. Keep the customer tab open for its pickup PIN. Back in the queue, choose **Approve to print** on the matching number. This updates the status only. To finish and purge the PDF, choose **Mark Ready**, **Complete Handover** and enter the test PIN. Never send a test document to a physical printer.
