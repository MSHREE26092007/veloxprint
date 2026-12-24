import { DEFAULT_RATES } from "../src/lib/pricing";
import { test, expect } from "@playwright/test";
import QRCode from "qrcode";
import sharp from "sharp";
import { ADMIN, orderMeta, pdfBytes, testHub } from "./helpers";
import type { Order } from "../src/types/print";
import type { PaymentConfig } from "../src/types/payments";

test("customer uploads, saves a private pass, and shop completes the order", async ({ page, browser, request, isMobile }) => {
  await testHub(request);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Print in minutes/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Views" }).getByRole("link", { name: /Shop Queue|Queue/ })).toHaveCount(0);
  await expect(page.locator('a[href^="/admin"]')).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Views" }).locator('a[href="/payment"]')).toBeVisible();
  await page.getByLabel("Upload documents").setInputFiles({ name: "browser-order.pdf", mimeType: "application/pdf", buffer: await pdfBytes() });
  await page.getByPlaceholder("Aarav Sharma").fill("Browser Customer");
  await page.getByPlaceholder("98765 43210").fill("9876543211");
  const review = page.getByRole("button", { name: /Review order/ });
  await expect(review).toBeEnabled();
  await review.click();
  const summary = page.getByRole("dialog", { name: "Review your order" });
  await expect(summary.getByText("browser-order.pdf")).toBeVisible();
  await expect(summary.getByText("₹6.00").first()).toBeVisible();
  await summary.getByRole("button", { name: "Edit" }).click();
  await expect(summary).toBeHidden();
  await review.click();
  const place = summary.getByRole("button", { name: "Place order" });
  // Lose the first desktop response after a real commit. A retry should recover the same pass.
  let original: Order | undefined;
  if (!isMobile) {
    await page.route("**/api/orders/create", async route => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(201);
      original = await committed.json();
      await route.fulfill({ status: 503, json: { error: "Response interrupted" } });
    }, { times: 1 });
    await place.click();
    await expect(summary.getByText(/avoid a duplicate/)).toBeVisible();
  }
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/orders/create") && response.request().method() === "POST");
  await summary.getByRole("button", { name: isMobile ? "Place order" : "Retry checkout" }).click();
  const response = await responsePromise;
  expect(response.status(), await response.text()).toBe(isMobile ? 201 : 200);
  const order = await response.json();
  if (!isMobile) expect(order.id).toBe(original?.id);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("velox_order_access_v1"))).toContain(order.id);
  const checkout = page.getByRole("dialog", { name: "Complete payment" });
  await expect(checkout.getByText("Order placed")).toBeVisible();
  await expect(checkout.getByRole("button", { name: "Paid by UPI? Send proof" })).toBeVisible();
  await checkout.getByRole("button", { name: "View order journey" }).click();
  await expect(page).toHaveURL("/order/" + order.orderNumber);
  const progress = page.getByRole("region", { name: "Order progress" });
  await expect(progress.getByText("Order received")).toBeVisible();
  await progress.getByRole("button", { name: "Preview Ready" }).click();
  await expect(progress.getByText(/head to the print shop/i)).toBeVisible();
  await progress.getByRole("button", { name: "Back to order" }).click();
  await expect(progress.locator('[aria-current="step"]')).toHaveText("Placed");
  await expect(page.getByText("#" + order.orderNumber, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy secret code" })).toHaveText(order.pickupPin.split("").join(" "));
  await expect(page.getByText("UNPAID", { exact: true })).toBeVisible();
  const receipt = page.getByRole("button", { name: "Download receipt (PDF)" });
  await expect(receipt).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Copy secret code" })).toHaveText(order.pickupPin.split("").join(" "));

  if (isMobile) {
    await page.getByRole("button", { name: /Payment options/ }).click();
    await checkout.getByRole("button", { name: "Paid by UPI? Send proof" }).click();
    await checkout.getByLabel("UPI transaction ID").fill("123456789012");
    const upload = checkout.getByRole("button", { name: "Submit payment proof" });
    await expect(upload).toBeDisabled();
    const buffer = await sharp({ create: { width: 380, height: 695, channels: 3, background: "#ededff" } }).png().toBuffer();
    await checkout.getByLabel("Payment screenshot").setInputFiles({ name: "demo.png", mimeType: "image/png", buffer });
    await upload.click();
    const submitted = page.getByRole("dialog", { name: "Payment under review" });
    await expect(submitted.getByText("Awaiting shop review")).toBeVisible();
    await expect(submitted.getByText("123456789012")).toBeVisible();
    await expect(submitted.getByText("Pay at the shop counter")).toHaveCount(0);
    await page.reload();
    await expect(progress.getByText("Awaiting shop review")).toBeVisible();
    await expect(receipt).toHaveCount(0);
    await expect(page.getByRole("button", { name: /View UPI submission/ })).toBeVisible();
  }

  const operatorContext = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: page.viewportSize() ?? undefined });
  const operator = await operatorContext.newPage();
  operator.on("pageerror", error => errors.push(error.message));
  const queueGate = Promise.withResolvers<void>();
  let queueRequests = 0;
  await operator.route("**/api/orders", async route => {
    queueRequests++;
    await queueGate.promise;
    await route.continue();
  });
  await operator.goto("/admin/queue");
  await expect(operator.getByRole("button", { name: "Unlock terminal" })).toBeVisible();
  await expect(operator.locator("article")).toHaveCount(0);
  expect(queueRequests).toBe(0);
  await operator.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await operator.getByRole("button", { name: "Unlock terminal" }).click();
  const job = operator.locator("article").filter({ hasText: "#" + order.orderNumber });
  try {
    await expect.poll(() => queueRequests).toBeGreaterThan(0);
    // The customer header no longer reads private queue data. Hold the admin
    // request across two refresh ticks: periodic polling must not overlap it.
    await new Promise(resolve => setTimeout(resolve, 10_500));
    expect(queueRequests).toBe(1);
  } finally { queueGate.resolve(); }
  await expect(job).toBeVisible();
  await operator.unroute("**/api/orders");
  // The operator key survives a same-tab reload without exposing it to the
  // customer context or causing a server/client hydration mismatch.
  await operator.reload();
  await expect(job).toBeVisible();
  await operator.getByLabel("Find an order by number or phone").fill("+91 98765 43211");
  const searchResponse = operator.waitForResponse(response => response.url().includes("/api/orders?phone=9876543211"));
  await operator.getByRole("button", { name: "Search", exact: true }).click();
  expect((await searchResponse).status()).toBe(200);
  await expect(job).toBeVisible();
  await operator.getByRole("button", { name: "Show recent queue" }).click();
  await expect(job).toBeVisible();
  await job.getByRole("button", { name: "Order details", exact: true }).click();
  const details = operator.getByRole("dialog", { name: `Order details for ${order.orderNumber}` });
  await expect(details).toBeVisible();
  await expect(operator).toHaveURL(/\/admin\/queue$/);
  await expect(details.getByText("Browser Customer", { exact: true })).toBeVisible();
  await expect(details.getByText("9876543211", { exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Copy secret code" })).toHaveCount(0);
  await details.getByRole("button", { name: "Close order details" }).click();
  await expect(details).toBeHidden();
  await expect(job).toBeVisible();

  const approve = job.getByRole("button", { name: "Approve to print", exact: true });
  await expect(approve).toBeDisabled();
  if (isMobile) {
    await operator.getByRole("button", { name: /UPI proofs/ }).click();
    await expect(job.getByText("UPI proof received")).toBeVisible();
    await operator.getByRole("button", { name: /All orders/ }).click();
  }
  await job.getByRole("button", { name: isMobile ? "Review UPI proof" : "Confirm payment", exact: true }).click();
  const payment = operator.getByRole("dialog", { name: `Confirm payment for ${order.orderNumber}` });
  await payment.getByLabel("Payment method").selectOption({ label: "UPI or bank transfer" });
  const confirm = payment.getByRole("button", { name: "Confirm payment received", exact: true });
  await expect(confirm).toBeDisabled();
  if (isMobile) {
    await expect(payment.getByLabel("Payment reference", { exact: true })).toHaveValue("123456789012");
    const screenshot = payment.getByRole("img", { name: "Customer UPI payment screenshot" });
    await expect(screenshot).toBeVisible();
    await expect.poll(() => screenshot.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(380);
    await payment.getByRole("button", { name: /Enlarge screenshot/ }).click();
    await payment.getByRole("button", { name: /Collapse screenshot/ }).click();
  } else {
    await payment.getByLabel("Payment received in full").check();
    await expect(confirm).toBeDisabled();
    await payment.getByLabel("Payment reference", { exact: true }).fill("E2E-UPI-RECEIPT");
    // Changing the reference requires the operator to acknowledge the checked receipt again.
    await expect(payment.getByLabel("Payment received in full")).not.toBeChecked();
    await expect(confirm).toBeDisabled();
  }
  await payment.getByLabel("Payment received in full").check();
  const paidResponse = operator.waitForResponse(response => response.url().endsWith("/api/orders/verify-upi") && response.request().method() === "POST");
  await confirm.click();
  const paid = await paidResponse;
  expect(paid.status(), await paid.text()).toBe(200);
  expect(await paid.json()).toMatchObject({ paymentStatus: "paid", paymentMethod: "manual", orderStatus: "queued" });
  await expect(payment).toBeHidden();
  await expect(approve).toBeEnabled();
  await expect(job.getByRole("button", { name: "Mark Ready", exact: true })).toHaveCount(0);
  const approvedResponse = operator.waitForResponse(response => response.url().endsWith("/api/orders/status") && response.request().method() === "PATCH");
  await approve.click();
  const approved = await approvedResponse;
  expect(approved.status(), await approved.text()).toBe(200);
  expect(await approved.json()).toMatchObject({ paymentStatus: "paid", orderStatus: "printing" });
  await job.getByRole("button", { name: "Mark Ready" }).click();
  await job.getByRole("button", { name: "Complete Handover" }).click();
  await operator.getByLabel("Customer handover PIN").fill(order.pickupPin);
  await operator.getByRole("button", { name: "Verify code & complete handover" }).click();
  await expect(job).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("COLLECTED", { exact: true })).toBeVisible();
  await expect(page.getByText("Uploaded files deleted from print storage")).toBeVisible();
  const download = page.waitForEvent("download");
  await receipt.click();
  const pdf = await download;
  expect(pdf.suggestedFilename()).toBe(`VeloxPrint-${order.orderNumber}-receipt.pdf`);
  expect(await pdf.failure()).toBeNull();
  await page.goto("/track");
  await expect(page.getByText("#" + order.orderNumber, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove saved data" }).click();
  await page.getByRole("button", { name: "Clear this browser" }).click();
  await expect(page.getByText(/Saved passes and personal details were cleared/)).toBeVisible();
  await page.goto("/order/" + order.orderNumber);
  await expect(page.getByRole("heading", { name: "Open your private pickup pass" })).toBeVisible();
  await page.getByLabel("Order phone number").fill("9876543211");
  await page.getByLabel("Pickup PIN", { exact: true }).fill(order.pickupPin);
  await page.getByRole("button", { name: "Open pass", exact: true }).click();
  await expect(page.getByText("COLLECTED", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  await operatorContext.close();
});

test("customer payment page displays the configured QR and UPI without confirming an order", async ({ page, context }) => {
  await page.route("**/api/hubs", route => route.fulfill({ json: [openHub] }));
  const upiId = "qa-print@upi";
  const payee = "QA Print Counter";
  const qrPath = "/payments/e2e-merchant-qr.png";
  const config: PaymentConfig = {
    provider: "manual", onlineAvailable: false, testMode: true, counterAvailable: true,
    upiId, upiPayeeName: payee, upiQrImage: qrPath,
  };
  const uri = `upi://pay?${new URLSearchParams({ pa: upiId, pn: payee, cu: "INR" })}`;
  const qr = await QRCode.toBuffer(uri, { width: 256 });
  const mutations: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/api/") && !["GET", "HEAD"].includes(request.method())) {
      mutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  // The display uses only a synthetic payee and an in-memory QR fixture. No
  // payment app or provider is opened, and no order is created by this page.
  await page.route("**/api/payments/config", route => route.fulfill({ json: config }));
  await page.route(`**${qrPath}`, route => route.fulfill({ contentType: "image/png", body: qr }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "Views" });
  await expect(navigation.getByRole("link", { name: /Shop Queue|Queue/ })).toHaveCount(0);
  await navigation.locator('a[href="/payment"]').click();
  await expect(page).toHaveURL(/\/payment$/);
  await expect(page.getByRole("heading", { level: 1, name: "Pay by UPI" })).toBeVisible();
  const payment = page.getByRole("region", { name: "Direct UPI payment" });
  await expect(payment.getByText(payee, { exact: true })).toBeVisible();
  await expect(payment.getByText(upiId, { exact: true })).toBeVisible();
  const image = payment.getByRole("img", { name: `UPI payment QR code for ${payee}` });
  await expect(image).toBeVisible();
  await expect(image).toHaveJSProperty("src", new URL(qrPath, page.url()).href);
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const openUpi = payment.getByRole("link", { name: "Open UPI app" });
  const paymentUri = new URL((await openUpi.getAttribute("href"))!);
  expect(paymentUri.protocol).toBe("upi:");
  expect(paymentUri.hostname).toBe("pay");
  expect(paymentUri.searchParams.get("pa")).toBe(upiId);
  expect(paymentUri.searchParams.get("pn")).toBe(payee);
  expect(paymentUri.searchParams.get("cu")).toBe("INR");
  expect(paymentUri.searchParams.has("am")).toBe(false);
  await payment.getByRole("button", { name: "Copy UPI ID", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(upiId);
  await expect(payment.getByText("The shop confirms payment after checking receipt.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(mutations).toEqual([]);
  expect(errors).toEqual([]);
});

test("payment status waits for configuration and uses Razorpay reconciliation", async ({ page, request }) => {
  // Reuse a single synthetic order per project to stay within the production request budget.
  const hub = await testHub(request);
  const created = await request.post("/api/orders/create", { multipart: {
    meta: JSON.stringify(orderMeta(hub.id)),
    "file_client-1": { name: "payment-config.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(created.status(), await created.text()).toBe(201);
  const { accessToken, ...order } = await created.json() as Order & { accessToken: string };
  await page.addInitScript(({ saved, token }) => {
    localStorage.setItem("velox_order_access_v1", JSON.stringify([{ ...saved, token }]));
  }, { saved: { id: order.id, orderNumber: order.orderNumber, createdAt: order.createdAt }, token: accessToken });

  const configGate = Promise.withResolvers<void>();
  let configRequested = false;
  const reconciliations: { method: string; body: unknown; token?: string }[] = [];
  // This is a browser-routing regression: no provider or other payment endpoint may run.
  await page.route(url => url.hostname === "razorpay.com" || url.hostname.endsWith(".razorpay.com"), route => route.abort());
  await page.route("**/api/payments/**", route => route.abort());
  await page.route("**/api/payments/config", async route => {
    configRequested = true;
    await configGate.promise;
    await route.fulfill({ json: {
      provider: "razorpay", onlineAvailable: true, testMode: true, upiId: null,
      upiPayeeName: null, upiQrImage: null, counterAvailable: true,
    } });
  });
  await page.route("**/api/payments/reconcile", async route => {
    const req = route.request();
    reconciliations.push({ method: req.method(), body: req.postDataJSON(), token: req.headers()["x-velox-order"] });
    await route.fulfill({ json: { ...order, razorpayOrderId: "order_E2EConfigRace" } });
  });

  try {
    await page.goto("/order/" + order.orderNumber);
    await page.getByRole("button", { name: /Payment options/ }).click();
    const dialog = page.getByRole("dialog", { name: "Complete payment" });
    const check = dialog.getByRole("button", { name: "Check payment status" });
    await expect.poll(() => configRequested).toBe(true);
    await expect(check).toBeDisabled();
    expect(reconciliations).toHaveLength(0);
    await expect(dialog.getByRole("status")).toHaveCount(0);

    configGate.resolve();
    await expect(check).toBeEnabled();
    await check.click();
    await expect(dialog.getByRole("status")).toHaveText(
      "Payment is still pending. If money was debited, wait for confirmation and check again before paying.",
    );
    expect(reconciliations).toEqual([{ method: "POST", body: { orderId: order.id }, token: accessToken }]);
    await expect(dialog.getByText("The shop has not confirmed payment yet.", { exact: false })).toHaveCount(0);
  } finally {
    configGate.resolve();
  }
});

const openHub = {
  id: "available", name: "Main Street Print", address: "17 Main Street", store_status: "busy",
  avg_wait_mins: 20, is_active: true,
};

test("no shops pauses checkout and direct UPI, rechecking restores a draft", async ({ page }) => {
  let mode = "empty";
  await page.route("**/api/hubs", route => {
    if (mode === "error") return route.fulfill({ status: 503, json: { error: "Offline" } });
    const hubs = mode === "empty" ? [] : [{ ...openHub, store_status: mode }];
    return route.fulfill({ json: hubs });
  });
  await page.route("**/api/payments/config", route => route.fulfill({ json: { upiId: "qa@upi", upiPayeeName: "Test" } }));
  await page.goto("/");
  const paused = page.getByText("New orders are paused");
  await expect(paused).toBeVisible();
  await expect(page.getByLabel("Upload documents")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View my orders" })).toHaveAttribute("href", "/track");
  const retry = page.getByRole("button", { name: "Check again" });
  mode = "error";
  await retry.click();
  await expect(page.getByText(/couldn’t check shop availability/)).toBeVisible();
  mode = "busy";
  await retry.click();
  await page.getByLabel("Upload documents").setInputFiles({ name: "draft.pdf", mimeType: "application/pdf", buffer: await pdfBytes() });
  await expect(page.getByText("draft.pdf", { exact: true })).toBeVisible();
  mode = "closed";
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(paused).toBeVisible();
  await expect(page.getByText(/Keep this tab open/)).toBeVisible();
  mode = "open";
  await retry.click();
  await expect(page.getByText("draft.pdf", { exact: true })).toBeVisible();
  mode = "closed";
  await page.goto("/payment");
  await expect(paused).toBeVisible();
  await expect(page.getByText("qa@upi")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open UPI app" })).toHaveCount(0);
});

test("operator can reopen an inactive shop without creating a duplicate", async ({ page }) => {
  const shop = { ...openHub, store_status: "open", avg_wait_mins: 0 };
  let published = false;
  let publicReadAfterSave = false;
  await page.route("**/api/orders", route => route.fulfill({ json: [] }));
  await page.route("**/api/hubs?all=1", route => route.fulfill({ json: [
    published ? shop : { ...shop, is_active: false, store_status: "closed" },
  ] }));
  await page.route("**/api/hubs", route => {
    if (route.request().method() === "PATCH") {
      expect(route.request().postDataJSON()).toMatchObject({ id: openHub.id, is_active: true, store_status: "open" });
      published = true;
      return route.fulfill({ json: { ok: true, hub: shop } });
    }
    if (published && !route.request().headers()["x-velox-admin"]) publicReadAfterSave = true;
    return route.fulfill({ json: published ? [shop] : [] });
  });
  await page.goto("/admin/queue#open-shop");
  const reopen = page.getByRole("button", { name: "Open for live orders" });
  await expect(reopen).toHaveCount(0);
  await page.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await page.getByRole("button", { name: "Unlock terminal" }).click();
  await expect(page.getByRole("region", { name: shop.name })).toContainText(shop.address);
  expect(published).toBe(false);
  await reopen.click();
  await expect(page.getByText(/Visible to customers and accepting orders/)).toBeVisible();
  await expect(reopen).toHaveCount(0);
  expect(published).toBe(true);
  expect(publicReadAfterSave).toBe(true);
  await page.reload();
  await expect(page.getByText("1 active shop accepting orders")).toBeAttached();
  await expect(reopen).toHaveCount(0);
});

test("operator sees a failed readiness check and can set up a shop", async ({ page }) => {
  let added = false;
  await page.route("**/api/hubs?all=1", route => route.fulfill({ json: added ? [openHub] : [] }));
  await page.route("**/api/hubs", async route => {
    if (route.request().method() !== "PUT") return route.continue();
    expect(route.request().postDataJSON()).toMatchObject({ name: openHub.name, address: openHub.address, is_active: true, store_status: "open" });
    added = true;
    return route.fulfill({ json: { ...openHub, store_status: "open" } });
  });
  await page.route("**/api/healthz", route => route.fulfill({ status: added ? 200 : 503, json: {
    productionReady: added, mode: "supabase", paymentsMode: "manual",
    problems: added ? [] : ["Configure at least one active, open print hub."],
  } }));
  await page.goto("/admin/queue");
  await expect(page.getByRole("region", { name: "Launch checks" })).toHaveCount(0);
  await page.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await page.getByRole("button", { name: "Unlock terminal" }).click();
  await expect(page.getByText("Configure at least one active, open print hub.")).toBeVisible();
  await page.getByRole("button", { name: "Set up a shop" }).click();
  await page.getByLabel("Shop name").fill(openHub.name);
  await page.getByLabel("Full address").fill(openHub.address);
  await page.getByRole("button", { name: "Save hub" }).click();
  await expect(page.getByText("Configuration passed")).toBeVisible();
  await expect(page.getByText("1 active shop accepting orders")).toBeVisible();
  await page.getByRole("button", { name: "Review rates and locations" }).click();
  await expect(page.getByText("Live rate card", { exact: true })).toBeVisible();
});

test("delivery review keeps location optional and handles a price change before upload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("velox_location", JSON.stringify({ lat: 0, lng: 0, accuracy: 10 })));
  await page.route("**/api/hubs", route => route.fulfill({ json: [openHub] }));
  await page.goto("/");
  await page.getByLabel("Upload documents").setInputFiles({ name: "delivery.pdf", mimeType: "application/pdf", buffer: await pdfBytes() });
  await page.getByPlaceholder("Aarav Sharma").fill("Delivery Customer");
  await page.getByPlaceholder("98765 43210").fill("9876543211");
  await page.getByRole("button", { name: /Hyperlocal Delivery/ }).click();
  await page.getByLabel("Delivery address").fill("Main Street\nBuilding 4, Floor 1");
  await page.getByRole("button", { name: /Review order/ }).click();
  const dialog = page.getByRole("dialog", { name: "Review your order" });
  await expect(dialog.getByText("Main Street Building 4, Floor 1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("₹31.00")).toBeVisible();
  await dialog.getByRole("button", { name: "Edit" }).click();
  const detected = "Raja Muthiah Road, Periamet, Chennai, Tamil Nadu, 600012, India";
  await page.route("https://nominatim.openstreetmap.org/reverse**", route => route.fulfill({ json: { display_name: detected } }));
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 13.0827, longitude: 80.2707, accuracy: 10 });
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText(detected, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Delivery address")).toHaveValue(/Main Street/);
  await page.getByLabel("Delivery address").fill("");
  await page.getByRole("button", { name: "Update my location" }).click();
  await expect(page.getByLabel("Delivery address")).toHaveValue(detected);
  await page.getByLabel("Include GPS coordinates").check();
  await page.getByRole("button", { name: /Review order/ }).click();
  await expect(dialog.getByText(/GPS 13.08270, 80.27070/)).toBeVisible();
  await page.route("**/api/rates", async route => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...await response.json(), deliveryFee: 40 } });
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("button", { name: "Place order" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("button", { name: /Review order/ }).click();
  await expect(dialog.getByText("₹46.00")).toBeVisible();
});

test("a delivery tour stays separate from shop updates and PIN handover", async ({ page }) => {
  const order: Order = {
    id: "demo", orderNumber: "VP-4876", customerName: "Test Customer", customerPhone: "9876543210", pickupPin: "9876",
    hubId: null, fulfillmentType: "delivery", deliveryAddress: "Floor 2, Test Street", totalAmount: 83,
    createdAt: "2026-02-02", paymentStatus: "paid", paymentRef: null, orderStatus: "queued", items: [],
  };
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function() {
      const root = document.documentElement;
      root.dataset.notes = String(Number(root.dataset.notes ?? 0) + 1);
      return create.call(this);
    };
  });
  const writes: string[] = [];
  await page.route("**/api/orders**", route => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    return route.fulfill({ json: order });
  });
  await page.goto("/order/" + order.orderNumber);
  const progress = page.getByRole("region", { name: "Order progress" });
  await expect(progress.getByText("In the print queue")).toBeVisible();
  const chime = page.getByRole("button", { name: /Chime when ready/ });
  await expect(chime).toHaveAttribute("aria-pressed", "false");
  await chime.click();
  await expect(chime).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-notes", "1");
  await progress.getByRole("button", { name: "Preview Delivered" }).click();
  await expect(progress.getByText("Journey preview", { exact: true })).toBeVisible();
  await expect(page.getByText("PAID", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-notes", "1");
  order.orderStatus = "printing";
  await expect(progress.getByText("Printing your documents")).toBeVisible({ timeout: 10_000 });
  await expect(progress.getByRole("button", { name: "Back to order" })).toHaveCount(0);
  order.orderStatus = "ready";
  await expect(progress.getByText("Ready for delivery")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Delivery pass", { exact: true })).toBeVisible();
  await expect(chime).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-notes", "3");
  await expect(page.getByRole("button", { name: "Copy secret code" })).toBeVisible();
  order.orderStatus = "collected";
  await expect(page.getByText("DELIVERED", { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Copy secret code" })).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("the public tour plays, pauses and supports manual steps with reduced motion", async ({ page }) => {
  await page.goto("/help#journey");
  const demo = page.getByRole("region", { name: "How it works" });
  const current = demo.locator('[aria-current="step"]');
  await demo.getByRole("button", { name: "Play tour" }).click();
  await expect(current).toHaveText("Placed");
  await demo.getByRole("button", { name: "Pause tour" }).click();
  await expect(demo.getByRole("button", { name: "Resume" })).toBeVisible();
  await demo.getByRole("button", { name: "Resume" }).click();
  for (const label of ["Paid", "Printing", "Ready", "Delivered"]) {
    await expect(current).toHaveText(label, { timeout: 8_000 });
  }
  await expect(demo.getByRole("button", { name: "Play tour" })).toBeVisible({ timeout: 8_000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await demo.getByRole("button", { name: "Pickup", exact: true }).click();
  await expect(demo.getByRole("button", { name: "Play tour" })).toBeHidden();
  await demo.getByRole("button", { name: "Preview Collected" }).click();
  await expect(current).toHaveText("Collected");
  expect(await demo.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("estimates work while shops are paused, handle missing prices and compare per-copy duplex costs", async ({ page }) => {
  let online = false;
  const changes: string[] = [];
  await page.route("**/api/**", route => {
    const req = route.request();
    if (req.method() !== "GET") changes.push(req.url());
    if (req.url().endsWith("/api/hubs")) return route.fulfill({ json: [] });
    if (req.url().endsWith("/api/rates")) return online
      ? route.fulfill({ json: { ...DEFAULT_RATES, gstPercent: 18 } })
      : route.fulfill({ status: 503, json: { error: "Rates offline" } });
    return route.continue();
  });
  await page.goto("/");
  await page.getByRole("link", { name: "Estimate print cost" }).click();
  await expect(page.getByText(/Current rates are unavailable/)).toBeVisible();
  await expect(page.locator("output")).toHaveCount(0);
  online = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(/Ordering is paused/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a new order" })).toHaveCount(0);
  await page.getByLabel("Pages per copy").fill("15");
  await page.getByLabel("Copies", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Color", exact: true }).click();
  await page.getByRole("combobox", { name: "Finishing" }).selectOption("spiral");
  await page.getByRole("button", { name: "Delivery", exact: true }).click();
  const total = page.locator("output");
  await expect(total).toHaveText("₹449.80");
  await page.getByRole("button", { name: /Save ₹70.80/ }).click();
  await expect(total).toHaveText("₹379.00");
  await expect(page.getByText("30 printed pages · 16 sheets")).toBeVisible();
  await page.getByRole("button", { name: "Copy estimate" }).click();
  await expect(page.getByText(/Estimate copied|Select and copy this estimate/)).toBeVisible();
  await page.getByLabel("Pages per copy").fill("2001");
  await expect(page.getByRole("region", { name: "Print settings" }).getByRole("alert")).toContainText("whole numbers");
  await expect(total).toHaveText("—");
  await expect(page.getByRole("button", { name: "Copy estimate" })).toHaveCount(0);
  expect(changes).toEqual([]);
});
