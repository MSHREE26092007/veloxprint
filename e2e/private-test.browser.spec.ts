import { expect, test } from "@playwright/test";
import { createHmac } from "node:crypto";
import { ADMIN, orderMeta, pdfBytes } from "./helpers";

test("only a signed customer link can queue a PDF at a closed shop, and only admin can approve", async ({ page, request }) => {
  const saved = await request.put("/api/hubs", { headers: ADMIN, data: {
    id: "closed-test-counter", name: "Closed Test Counter", address: "Private test address",
    avg_wait_mins: 10, is_active: false, store_status: "closed",
  } });
  expect(saved.status(), await saved.text()).toBe(200);
  const hub = await saved.json();
  const passUrl = "/api/test-orders/pass", checkout = "/api/test-orders";
  expect((await request.post(passUrl, { data: { hubId: hub.id } })).status()).toBe(401);
  expect((await request.post(checkout)).status()).toBe(401);
  const expired = [hub.id, Date.now() - 60000, "a".repeat(48)].join(".");
  const signature = createHmac("sha256", ADMIN["x-velox-admin"]).update("velox-private-v1:" + expired).digest("hex");
  expect((await request.get(checkout, { headers: { "x-velox-test": expired + "." + signature } })).status()).toBe(401);
  const file = { name: "closed-counter.pdf", mimeType: "application/pdf", buffer: await pdfBytes() };
  const meta = { ...orderMeta(hub.id), operatorTest: true };
  const multipart = { meta: JSON.stringify(meta), "file_client-1": file };
  await page.goto("/test-order");
  await expect(page.getByText(/Open a fresh private test link/)).toBeVisible();
  await expect(page.getByLabel("Upload test PDF")).toHaveCount(0);

  await page.goto("/admin/queue");
  const issue = page.getByRole("button", { name: "Create 15-minute test link" });
  await expect(issue).toHaveCount(0);
  await page.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await page.getByRole("button", { name: "Unlock terminal" }).click();
  await expect(issue).toBeVisible();
  const select = page.getByLabel("Closed shop for test");
  if (await select.count()) await select.selectOption(hub.id);
  await issue.click();
  const link = page.getByRole("link", { name: "Open customer test page" });
  const url = new URL((await link.getAttribute("href"))!);
  const pass = url.hash.slice(1);
  expect(url.pathname).toBe("/test-order");
  expect(pass).not.toContain(ADMIN["x-velox-admin"]);
  expect((await request.get(checkout, { headers: { "x-velox-test": pass + "1" } })).status()).toBe(401);

  const opened = page.context().waitForEvent("page");
  await link.click();
  const customer = await opened;
  await expect(customer.getByRole("heading", { name: "Print a PDF" })).toBeVisible();
  expect(new URL(customer.url()).hash).toBe("");
  expect(await customer.evaluate(() => sessionStorage.getItem("velox_admin_secret"))).toBeNull();
  await expect(customer.getByText("Orders & print approvals")).toHaveCount(0);
  await customer.getByLabel("Upload test PDF").setInputFiles(file);
  await expect(customer.getByText(/3 pages ·/)).toBeVisible();
  await customer.getByLabel("Copies", { exact: true }).fill("2");
  const response = customer.waitForResponse(r => r.url().endsWith(checkout) && r.request().method() === "POST");
  await customer.getByRole("button", { name: "Place ₹0 test order" }).click();
  const created = await response;
  expect(created.status(), await created.text()).toBe(201);
  const receipt = await created.json();
  expect(receipt).toMatchObject({ totalAmount: 0, orderStatus: "queued", orderNumber: expect.stringMatching(/^VP-TEST-\d{8}$/) });
  expect(receipt).not.toHaveProperty("accessToken");
  await expect(customer.getByText(receipt.orderNumber)).toBeVisible();
  const headers = { "x-velox-test": pass };
  const changed = { ...meta, expectedTotalPaise: 1 };
  const duplicate = await request.post(checkout, { headers, multipart: { ...multipart, meta: JSON.stringify(changed) } });
  expect(duplicate.status()).toBe(409);
  const read = async () => (await request.get("/api/orders?number=" + receipt.orderNumber, { headers: ADMIN })).json();
  const [order] = await read();
  expect(order).toMatchObject({ paymentId: null, pickupPin: "", hubId: hub.id, totalAmount: 0,
    items: [{ fileName: file.name, detectedPages: 3, copies: 2, itemTotal: 0, storagePath: null }] });
  expect((await request.patch("/api/orders/status", { headers, data: { orderId: order.id, status: "printing" } })).status()).toBe(401);
  await page.getByRole("button", { name: "Refresh orders" }).click();
  const job = page.locator("article").filter({ hasText: receipt.orderNumber });
  await expect(job.getByText("Private test · No charge")).toBeVisible();
  await job.getByRole("button", { name: "Approve to print" }).click();
  await expect(job.getByRole("button", { name: "Mark Ready" })).toBeVisible();
  expect((await read())[0].orderStatus).toBe("printing");
  expect(await (await request.get("/api/hubs")).json()).not.toContainEqual(expect.objectContaining({ id: hub.id }));
  expect(await (await request.get("/api/hubs?all=1", { headers: ADMIN })).json()).toContainEqual(
    expect.objectContaining({ id: hub.id, store_status: "closed", is_active: false }));
  await job.getByRole("button", { name: "Mark Ready" }).click();
  await job.getByRole("button", { name: "Complete Handover" }).click();
  await page.getByLabel("Customer handover PIN").fill(receipt.pickupPin);
  await page.getByRole("button", { name: "Verify code & complete handover" }).click();
  await expect(job).toHaveCount(0);
  await expect.poll(async () => (await read())[0].items[0].isFilePurged).toBe(true);
});
