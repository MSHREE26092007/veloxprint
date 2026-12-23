import { expect, test } from "@playwright/test";
import { ADMIN, orderMeta, pdfBytes } from "./helpers";

test("Test mode completes pickup without changing shops or sales", async ({ page, request }) => {
  const snapshot = async () => Promise.all(["orders", "hubs?all=1"].map(async path => {
    const response = await request.get("/api/" + path, { headers: ADMIN });
    expect(response.ok()).toBeTruthy();
    return response.json();
  }));
  const before = await snapshot();
  expect((await request.post("/api/simulation/pass")).status()).toBe(401);
  expect((await request.post("/api/simulation")).status()).toBe(401);
  await page.goto("/admin/queue");
  const start = page.getByRole("button", { name: "Start Test mode" });
  await expect(start).toHaveCount(0);
  await page.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
  await page.getByRole("button", { name: "Unlock terminal" }).click();
  await start.click();
  const link = page.getByRole("link", { name: "Open test customer dashboard" });
  const href = (await link.getAttribute("href"))!;
  const pass = href.split("#")[1];
  expect(Number(pass.split(".")[1]) - Date.now()).toBeGreaterThan(3500000);
  const headers = { "x-velox-test": pass };
  expect((await request.get("/api/test-orders", { headers })).status()).toBe(401);
  const wrongPrice = await request.post("/api/simulation", { headers, multipart: {
    meta: JSON.stringify({ ...orderMeta("simulation"), expectedTotalPaise: 1 }),
    "file_client-1": { name: "sample.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(wrongPrice.status()).toBe(409);
  const opened = page.context().waitForEvent("page");
  await link.click();
  const customer = await opened;
  await customer.getByText("Use a 14-page sample PDF").click();
  await customer.getByRole("button", { name: "Simulate payment" }).click();
  await expect(customer.getByText(/Payment simulated/)).toBeVisible();
  await page.getByText("Simulate printing").click();
  await expect(customer.getByText("Printing", { exact: true })).toBeVisible();
  await page.getByText("Mark test ready").click();
  await expect(customer.getByText("Ready", { exact: true })).toBeVisible();
  const pin = await customer.getByText(/Test pickup PIN/).locator("strong").innerText();
  await page.getByLabel("Test pickup PIN").fill(pin);
  await page.getByText("Confirm test pickup").click();
  await expect(customer.getByText("Collected", { exact: true })).toBeVisible();
  await page.getByText("Renew one-hour link").click();
  await expect(link).not.toHaveAttribute("href", href);
  expect(await snapshot()).toEqual(before);
});
