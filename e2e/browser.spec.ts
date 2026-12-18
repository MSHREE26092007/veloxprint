import { test, expect } from "@playwright/test";
import QRCode from "qrcode";
import { ADMIN, orderMeta, pdfBytes, testHub } from "./helpers";
import type { Order } from "../src/types/print";
import type { PaymentConfig } from "../src/types/payments";

test("customer uploads, saves a private pass, and shop completes the order", async ({ page, browser, request }) => {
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
  const place = page.getByRole("button", { name: /Place order/ });
  await expect(place).toBeEnabled();
  const responsePromise = page.waitForResponse(response => response.url().endsWith("/api/orders/create") && response.request().method() === "POST");
  await place.click();
  const response = await responsePromise;
  expect(response.status(), await response.text()).toBe(201);
  const order = await response.json();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("velox_order_access_v1"))).toContain(order.id);
  await page.goto("/order/" + order.orderNumber);
  await expect(page.getByText("#" + order.orderNumber, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy secret code" })).toHaveText(order.pickupPin.split("").join(" "));
  await expect(page.getByText("UNPAID", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.reload();
  await expect(page.getByRole("button", { name: "Copy secret code" })).toHaveText(order.pickupPin.split("").join(" "));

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
  await job.getByRole("button", { name: "Confirm payment", exact: true }).click();
  const payment = operator.getByRole("dialog", { name: `Confirm payment for ${order.orderNumber}` });
  await payment.getByLabel("Payment method").selectOption({ label: "UPI or bank transfer" });
  const confirm = payment.getByRole("button", { name: "Confirm payment received", exact: true });
  await expect(confirm).toBeDisabled();
  await payment.getByLabel("Payment received in full").check();
  await expect(confirm).toBeDisabled();
  await payment.getByLabel("Payment reference", { exact: true }).fill("E2E-UPI-" + order.orderNumber);
  // Changing the reference requires the operator to acknowledge the checked receipt again.
  await expect(payment.getByLabel("Payment received in full")).not.toBeChecked();
  await expect(confirm).toBeDisabled();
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
  await expect(page.getByText(/All files permanently wiped from server/)).toBeVisible();
  expect(errors).toEqual([]);
  await operatorContext.close();
});

test("customer payment page displays the configured QR and UPI without confirming an order", async ({ page, context }) => {
  await page.route("**/api/hubs", route => route.fulfill({ json: [
    { id: "qa", name: "Test shop", address: "Test location", is_active: true, store_status: "open", avg_wait_mins: 10 },
  ] }));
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
  // One synthetic order per browser project keeps the full suite at eight create requests.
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

test("paused shops allow estimates, protect contact fields and hide direct payments", async ({ page }) => {
  let open = false;
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST") writes.push(request.url());
  });
  await page.route("**/api/hubs", route => route.fulfill({ json: [
    { id: "shop", name: "Shop", address: "Shop address", is_active: true, store_status: open ? "busy" : "closed", avg_wait_mins: 15 },
  ] }));
  await page.route("**/api/payments/config", route => route.fulfill({ json: {
    provider: "manual", upiId: "qa-print@upi", upiPayeeName: "QA Print", counterAvailable: true,
  } }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "New orders are paused" })).toBeVisible();
  await expect(page.getByPlaceholder("Aarav Sharma")).toHaveCount(0);
  await page.getByRole("button", { name: "Try with Sample 14-Page PDF", exact: true }).click();
  await expect(page.getByText(/14 Total Pages/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Orders paused", exact: true }).last()).toBeDisabled();
  open = true;
  await page.getByRole("button", { name: "Check availability" }).click();
  await expect(page.getByPlaceholder("Aarav Sharma")).toBeVisible();
  await expect(page.getByText(/14 Total Pages/)).toBeVisible();
  open = false;
  await page.goto("/payment");
  await expect(page.getByRole("heading", { name: "New orders are paused" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open UPI app" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Open an existing pass" })).toBeVisible();
  expect(writes).toEqual([]);
});

test("operators can save a first shop privately, then make it available", async ({ page }) => {
  const shop = { id: "qa", name: "QA Print", address: "Test Campus Road", is_active: false, store_status: "open", avg_wait_mins: 10 };
  let saved = false;
  await page.route("**/api/hubs**", async route => {
    if (route.request().method() === "PUT") {
      Object.assign(shop, route.request().postDataJSON());
      saved = true;
      return route.fulfill({ json: shop });
    }
    return route.fulfill({ json: saved ? [shop] : [] });
  });
  await page.route("**/api/healthz", route => route.fulfill({ status: shop.is_active ? 200 : 503, json: {
    productionReady: shop.is_active, paymentsMode: "manual", payments: { upiId: "test@upi" },
    problems: shop.is_active ? [] : ["Configure at least one active, open print hub."],
  } }));
  await page.goto("/admin/queue");
  await page.getByLabel("Shop access key").fill(ADMIN["x-velox-admin"]);
  await page.getByRole("button", { name: "Unlock terminal" }).click();
  await page.getByRole("button", { name: "Set up first shop" }).click();
  await page.getByLabel("Shop name").fill(shop.name);
  await page.getByLabel("Full address").fill(shop.address);
  await expect(page.getByLabel("Active and visible to customers")).not.toBeChecked();
  await page.getByRole("button", { name: "Save hub" }).click();
  await page.getByRole("button", { name: "Edit QA Print" }).click();
  await page.getByLabel("Active and visible to customers").check();
  await page.getByRole("button", { name: "Save hub" }).click();
  await expect(page.getByText("1 shop accepting orders")).toBeVisible();
  await expect(page.getByText(/Setup checks passed/)).toBeVisible();
});
