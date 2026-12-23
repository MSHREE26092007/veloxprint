import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { ADMIN, orderMeta, pdfBytes } from "./helpers";

for (const delivery of [false, true]) {
  test(`Test UPI proof to ${delivery ? "delivery" : "pickup"} without changing shops or sales`, async ({ page, request }) => {
    const snapshot = async () => Promise.all(["orders", "hubs?all=1"].map(async path => {
      const response = await request.get("/api/" + path, { headers: ADMIN });
      expect(response.ok()).toBeTruthy();
      return response.json();
    }));
    const before = await snapshot();
    const writes: string[] = [];
    page.context().on("request", req => {
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET" && path.startsWith("/api/") && !path.startsWith("/api/simulation")) writes.push(path);
    });
    for (const path of ["/pass", "", "/review", "/proof"])
      expect((await request.post("/api/simulation" + path)).status()).toBe(401);
    await page.goto("/admin/queue");
    const start = page.getByRole("button", { name: "Start Test mode" });
    await expect(start).toHaveCount(0);
    await page.locator('input[type="password"]').fill(ADMIN["x-velox-admin"]);
    await page.getByRole("button", { name: "Unlock terminal" }).click();
    await start.click();
    const link = page.getByRole("link", { name: "Open test customer dashboard" });
    const href = (await link.getAttribute("href"))!;
    if (process.env.E2E_SPLIT_SITES) expect(new URL(href).origin).toBe("http://localhost:3100");
    const pass = href.split("#")[1];
    expect(Number(pass.split(".")[1]) - Date.now()).toBeGreaterThan(3500000);
    const headers = { "x-velox-test": pass };
    expect((await request.get("/api/test-orders", { headers })).status()).toBe(401);
    const file = { name: "sample.pdf", mimeType: "application/pdf", buffer: await pdfBytes() };
    const wrongPrice = await request.post("/api/simulation", { headers, multipart: {
      meta: JSON.stringify({ ...orderMeta("simulation"), expectedTotalPaise: 1 }), "file_client-1": file,
    } });
    expect(wrongPrice.status()).toBe(409);
    const opened = page.context().waitForEvent("page");
    await link.click();
    const customer = await opened;
    await expect(customer.getByText("Place test order")).toBeVisible();
    expect(await customer.evaluate(() => sessionStorage.getItem("velox_admin_secret"))).toBeNull();
    expect(new URL(customer.url()).hash).toBe("");
    if (delivery) {
      await customer.getByText("Use a 14-page sample PDF").click();
      await customer.getByLabel("Test fulfillment").selectOption("delivery");
    } else {
      await customer.getByLabel("Upload test PDF").setInputFiles(file);
      await expect(customer.getByText(/3 pages ·/)).toBeVisible();
    }
    const placed = customer.waitForResponse(r => r.url().endsWith("/api/simulation") && r.request().method() === "POST");
    await customer.getByText("Place test order").click();
    const { ticket, signature, pickupPin } = await (await placed).json();
    expect(ticket.stage).toBe("pending");
    expect(ticket.fulfillment).toBe(delivery ? "delivery" : "pickup");
    const order = { ticket, signature };
    const check = (data: object, auth = true) => request.post("/api/simulation/review", {
      headers: auth ? { ...ADMIN, ...headers } : headers, data: { order, ...data },
    });
    expect((await check({ action: "confirm", verified: true }, false)).status()).toBe(401);
    expect((await check({ action: "confirm", verified: true })).status()).toBe(409);
    expect((await check({ action: "print" })).status()).toBe(409);
    expect((await check({ action: "inspect", order: { signature, ticket: { ...ticket, total: 0.01 } } })).status()).toBe(403);
    const mode = page.getByRole("region", { name: "Test mode" });
    await expect(mode.getByText("Awaiting test proof")).toBeVisible();
    await expect(mode.getByText("Approve test printing")).toHaveCount(0);
    if (delivery) {
      await customer.getByText("Use sample proof").click();
    } else {
      await customer.getByLabel("Test UPI transaction ID").fill("TEST-DEMO123");
      const input = customer.getByLabel("Test payment screenshot");
      await input.setInputFiles({ name: "invalid.png", mimeType: "image/png", buffer: Buffer.from("no image") });
      await customer.getByText("Submit test payment proof").click();
      await expect(customer.getByRole("main").getByRole("alert")).toContainText("PNG or JPEG");
      const image = await sharp({ create: { width: 310, height: 490, channels: 3, background: "#e0e7ff" } }).png().toBuffer();
      await input.setInputFiles({ name: "test.png", mimeType: "image/png", buffer: image });
    }
    const id = delivery ? "TEST-" + ticket.orderNumber.slice(4).toUpperCase() : "TEST-DEMO123";
    await expect(customer.getByLabel("Test UPI transaction ID")).toHaveValue(id);
    await customer.getByText("Submit test payment proof").click();
    await expect(customer.getByRole("status")).toHaveText("Proof under review");
    await mode.getByText("Test UPI proofs (1)").click();
    await mode.getByText("Review test UPI proof").click();
    const dialog = page.getByRole("dialog", { name: "Review test UPI proof" });
    await expect(dialog.getByText(id)).toBeVisible();
    await expect(dialog.getByText(ticket.orderNumber)).toBeVisible();
    await expect(dialog.getByText("₹" + ticket.total.toFixed(2))).toBeVisible();
    const confirm = dialog.getByText("Confirm test payment");
    await expect(confirm).toBeDisabled();
    await expect.poll(() => dialog.getByRole("img").evaluate(el => (el as HTMLImageElement).naturalWidth)).toBe(delivery ? 800 : 310);
    await dialog.getByLabel("Payment received in full (simulation)").check();
    await confirm.click();
    await expect(customer.getByRole("status")).toHaveText("Payment verified (test)");
    await mode.getByText("Approve test printing").click();
    await expect(customer.getByRole("status")).toHaveText("Printing");
    await mode.getByText(delivery ? "Send test delivery" : "Mark test ready").click();
    await expect(customer.getByRole("status")).toHaveText(delivery ? "Out for delivery" : "Ready for pickup");
    const label = delivery ? "Test delivery PIN" : "Test pickup PIN";
    const pin = await customer.getByText(/^\d{4}$/).innerText();
    expect(pin).toBe(pickupPin);
    const finish = mode.getByText(delivery ? "Confirm test delivery" : "Confirm test pickup");
    await mode.getByLabel(label).fill("0000");
    await finish.click();
    await expect(mode.getByRole("alert")).toContainText("does not match");
    await mode.getByLabel(label).fill(pin);
    await finish.click();
    await expect(customer.getByRole("status")).toHaveText(delivery ? "Delivered" : "Collected");
    await page.getByText("Renew one-hour link").click();
    await expect(link).not.toHaveAttribute("href", href);
    await expect(mode.getByText("Test orders (0)")).toBeVisible();
    await mode.getByText("End test").click();
    await expect(start).toBeVisible();
    expect(writes).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });
}
