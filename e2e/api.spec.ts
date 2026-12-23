import { test, expect } from "@playwright/test";
import { ADMIN, CRON, orderMeta, pdfBytes, testHub } from "./helpers";

test("production backend requires a real active shop, including when samples exist", async ({ request }) => {
  // The suite starts with an isolated, unseeded database.
  const initial = await request.get("/api/healthz");
  expect(initial.status()).toBe(503);
  expect(await initial.json()).toMatchObject({ ok: false, productionReady: false });
  const sample = {
    name: "Campus Gate Hub", address: "Test address, Test Campus", latitude: null, longitude: null,
    avg_wait_mins: 10, is_active: true, store_status: "open",
  };
  expect((await request.put("/api/hubs", { headers: ADMIN, data: sample })).status()).toBe(400);
  const hidden = { ...sample, is_active: false, store_status: "closed" };
  const hub = await (await request.put("/api/hubs", { headers: ADMIN, data: hidden })).json();
  const publish = { id: hub.id, store_status: "open", is_active: true };
  expect((await request.patch("/api/hubs", { headers: ADMIN, data: publish })).status()).toBe(400);
  const edit = await request.put("/api/hubs", { headers: ADMIN, data: { ...hidden, id: hub.id, name: "QA Print Counter" } });
  expect(edit.status()).toBe(200);
  expect((await request.patch("/api/hubs", { data: publish })).status()).toBe(401);
  expect(await (await request.get("/api/hubs")).json()).toEqual([]);
  expect((await request.get("/api/healthz")).status()).toBe(503);
  const update = await request.patch("/api/hubs", { headers: ADMIN, data: publish });
  expect(update.status()).toBe(200);
  expect(await update.json()).toMatchObject({ ok: true, hub: publish });
  expect(await (await request.get("/api/hubs?all=1", { headers: ADMIN })).json()).toMatchObject([publish]);
  const active = await request.get("/api/healthz");
  expect(active.status()).toBe(200);
  expect(await active.json()).toMatchObject({ ok: true });
  expect(await (await request.get("/api/hubs")).json()).toMatchObject([{ name: "QA Print Counter" }]);
});

test("protected order, real server price, payment, print, PIN handover and deletion", async ({ request }) => {
  const hub = await testHub(request);
  expect((await request.get("/api/orders")).status()).toBe(401);
  expect((await request.get("/api/orders?phone=9876543210")).status()).toBe(401);
  const created = await request.post("/api/orders/create", { multipart: {
    meta: JSON.stringify(orderMeta(hub.id)), "file_client-1": { name: "test.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(created.status(), await created.text()).toBe(201);
  const order = await created.json();
  expect(order.totalAmount).toBe(108); // 3 actual pages × 2 copies × ₹8 + 2 spiral bindings × ₹30.
  expect(order.items[0].detectedPages).toBe(3);
  expect(order.items[0].billablePages).toBe(3);
  expect(order.items[0].storagePath).toBeNull();
  expect(order.accessToken).toHaveLength(43);
  const customer = { "x-velox-order": order.accessToken };
  expect((await request.get("/api/orders?id=" + order.id)).status()).toBe(401);
  expect((await request.get("/api/orders?id=" + order.id, { headers: customer })).status()).toBe(200);
  expect((await request.get("/api/orders?id=" + order.orderNumber, { headers: customer })).status()).toBe(200);
  expect((await request.get("/api/orders?id=" + order.orderNumber.slice(3), { headers: customer })).status()).toBe(200);
  expect((await request.get("/api/files/" + order.items[0].id)).status()).toBe(401);
  expect((await request.get("/api/files/" + order.items[0].id, { headers: ADMIN })).status()).toBe(200);
  const queue = await (await request.get("/api/orders", { headers: ADMIN })).json();
  expect(queue.find((item: { id: string }) => item.id === order.id).pickupPin).toBe("");

  const deniedHeaders: Record<string, string>[] = [{}, customer, { "x-velox-admin": "incorrect-operator-key" }];
  for (const headers of deniedHeaders) {
    expect((await request.post("/api/orders/verify-upi", { headers, data: { orderId: order.id } })).status()).toBe(401);
    expect((await request.patch("/api/orders/status", { headers, data: { orderId: order.id, status: "printing" } })).status()).toBe(401);
  }
  expect((await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: "printing" } })).status()).toBe(409);
  expect((await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: ["printing"] } })).status()).toBe(400);
  const paid = await request.post("/api/orders/verify-upi", { headers: ADMIN, data: { orderId: order.id, paymentRef: "CASH-COUNTER" } });
  expect(paid.status(), await paid.text()).toBe(200);
  expect(await paid.json()).toMatchObject({ paymentStatus: "paid", paymentMethod: "manual", orderStatus: "queued" });
  // A customer pass never grants print approval, even after the shop confirms payment.
  expect((await request.patch("/api/orders/status", { headers: customer, data: { orderId: order.id, status: "printing" } })).status()).toBe(401);
  expect(await (await request.get("/api/orders?id=" + order.id, { headers: customer })).json())
    .toMatchObject({ paymentStatus: "paid", orderStatus: "queued" });
  expect((await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: "ready" } })).status()).toBe(409);
  const approved = await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: "printing" } });
  expect(approved.status(), await approved.text()).toBe(200);
  expect(await approved.json()).toMatchObject({ paymentStatus: "paid", orderStatus: "printing" });
  // A repeated manual confirmation is harmless and cannot reset a job already approved.
  const repeated = await request.post("/api/orders/verify-upi", { headers: ADMIN, data: { orderId: order.id, paymentRef: "CASH-COUNTER" } });
  expect(repeated.status(), await repeated.text()).toBe(200);
  expect(await repeated.json()).toMatchObject({ paymentStatus: "paid", orderStatus: "printing" });
  expect((await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: "ready" } })).status()).toBe(200);
  expect((await request.patch("/api/orders/status", { headers: ADMIN, data: { orderId: order.id, status: "collected" } })).status()).toBe(409);
  expect((await request.post("/api/orders/purge", { headers: ADMIN, data: { orderId: order.id } })).status()).toBe(409);
  const badCode = order.pickupPin === "9999" ? "8888" : "9999";
  expect((await request.post("/api/orders/verify-handover", { headers: ADMIN, data: { orderId: order.id, code: badCode } })).status()).toBe(401);
  const handover = await request.post("/api/orders/verify-handover", { headers: ADMIN, data: { orderId: order.id, code: order.pickupPin } });
  expect(handover.status(), await handover.text()).toBe(200);
  const collected = (await handover.json()).order;
  expect(collected.orderStatus).toBe("collected");
  expect(collected.pickupPin).toBe("");
  expect(collected.items.every((item: { isFilePurged: boolean }) => item.isFilePurged)).toBe(true);
  expect((await request.get("/api/files/" + order.items[0].id, { headers: ADMIN })).status()).toBe(404);

  const recovered = await request.post("/api/orders/access", { data: { orderNumber: order.orderNumber, phone: "9876543210", pin: order.pickupPin } });
  expect(recovered.status(), await recovered.text()).toBe(200);
  const restored = await recovered.json();
  expect(restored.accessToken).not.toBe(order.accessToken);
  expect((await request.get("/api/orders?id=" + order.id, { headers: customer })).status()).toBe(401);
  expect((await request.get("/api/orders?id=" + order.id, { headers: { "x-velox-order": restored.accessToken } })).status()).toBe(200);
  expect((await request.get("/api/cron/purge")).status()).toBe(401);
  expect((await request.get("/api/cron/purge", { headers: CRON })).status()).toBe(200);
});

test("rejects missing documents, bad prices, and closed shops", async ({ request }) => {
  const hub = await testHub(request);
  const meta = orderMeta(hub.id);
  const missing = await request.post("/api/orders/create", { multipart: { meta: JSON.stringify(meta) } });
  expect(missing.status()).toBe(400);
  const invalidCopies = { ...meta, items: [{ ...meta.items[0], copies: -2 }] };
  const invalid = await request.post("/api/orders/create", { multipart: {
    meta: JSON.stringify(invalidCopies), "file_client-1": { name: "test.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(invalid.status()).toBe(400);
  const stale = await request.post("/api/orders/create", { multipart: {
    meta: JSON.stringify({ ...meta, expectedTotalPaise: 10799 }),
    "file_client-1": { name: "test.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(stale.status()).toBe(409);
  expect((await stale.json()).error).toContain("total has changed");
  await request.patch("/api/hubs", { headers: ADMIN, data: { id: hub.id, store_status: "closed" } });
  const closed = await request.post("/api/orders/create", { multipart: {
    meta: JSON.stringify({ ...meta, operatorTest: true }), "file_client-1": { name: "test.pdf", mimeType: "application/pdf", buffer: await pdfBytes() },
  } });
  expect(closed.status(), await closed.text()).toBe(409);
});
