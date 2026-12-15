import { test, expect } from "@playwright/test";
import { ADMIN, orderMeta, pdfBytes, testHub } from "./helpers";
import type { Order } from "../src/types/print";

test("customer uploads, saves a private pass, and shop completes the order", async ({ page, browser, request }) => {
  await testHub(request);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Print in minutes/ })).toBeVisible();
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
  await operator.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await operator.getByRole("button", { name: "Unlock terminal" }).click();
  const job = operator.locator("article").filter({ hasText: "#" + order.orderNumber });
  try {
    await expect.poll(() => queueRequests).toBeGreaterThan(0);
    // Both the queue page and header badge read orders. Hold their real requests
    // across two refresh ticks: neither consumer may start overlapping loads.
    await new Promise(resolve => setTimeout(resolve, 10_500));
    expect(queueRequests).toBe(2);
  } finally { queueGate.resolve(); }
  await expect(job).toBeVisible();
  await operator.unroute("**/api/orders");
  await operator.getByLabel("Find an order by number or phone").fill("+91 98765 43211");
  const searchResponse = operator.waitForResponse(response => response.url().includes("/api/orders?phone=9876543211"));
  await operator.getByRole("button", { name: "Search", exact: true }).click();
  expect((await searchResponse).status()).toBe(200);
  await expect(job).toBeVisible();
  await operator.getByRole("button", { name: "Show recent queue" }).click();
  await expect(job).toBeVisible();
  await job.getByRole("link", { name: "Order details" }).click();
  await expect(operator).toHaveURL(new RegExp("/order/" + order.orderNumber + "$"));
  await expect(operator.getByText("#" + order.orderNumber, { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(operator.getByRole("button", { name: "Copy secret code" })).toHaveCount(0);
  await operator.goBack();
  await expect(job).toBeVisible();
  await job.getByRole("button", { name: "Mark Paid (cash)" }).click();
  await job.getByRole("button", { name: /Start Printing/ }).click();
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
      provider: "razorpay", onlineAvailable: true, testMode: true, upiId: null, counterAvailable: true,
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
