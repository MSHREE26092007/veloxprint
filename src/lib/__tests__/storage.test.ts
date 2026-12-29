import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { CreateInput } from "@/lib/server/repository";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "velox-storage-"));
let repo: typeof import("@/lib/server/repository");
let db: import("better-sqlite3").Database;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const input = (): CreateInput => {
  const itemId = randomUUID();
  return {
    accessTokenHash: hash(randomUUID()), customerName: "Storage Test", customerPhone: "9876543210",
    hubId: "hub-1", fulfillmentType: "pickup", deliveryAddress: null,
    items: [{ id: itemId, fileName: "test.pdf", detectedPages: 2, pageRange: "all", billablePages: 2,
      colorMode: "bw", sides: "single", paperType: "A4-75", orientation: "auto", binding: "loose", copies: 1, itemTotal: 999 }],
    files: [{ itemId, name: "test.pdf", bytes: Buffer.from("server-validated-test-document") }],
  };
};

beforeAll(async () => {
  vi.stubEnv("VELOX_DATA_DIR", directory);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  vi.stubEnv("VERCEL", "");
  repo = await import("@/lib/server/repository");
  db = (await import("@/lib/server/db")).default;
});
afterAll(() => {
  db?.close();
  fs.rmSync(directory, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("durable order storage", () => {
  it("deduplicates concurrent checkouts without deleting the winning files or reviving rotated access", async () => {
    const { submitCheckout } = await import("../server/checkout");
    const { accessTokenHash, ...draft } = input();
    const key = hash(randomUUID());
    const [first, second] = await Promise.all([submitCheckout(draft, key), submitCheckout(draft, key)]);
    expect(first.order.id).toBe(second.order.id);
    expect(first.token).toBe(second.token);
    expect([first.replay, second.replay].sort()).toEqual([false, true]);
    expect(fs.readdirSync(path.join(directory, "uploads", first.order.id))).toHaveLength(1);
    expect((await repo.localFileBytes(first.order.items[0].id))?.bytes.toString()).toBe("server-validated-test-document");
    const changedFile = { ...draft.files[0], bytes: Buffer.from("different file") };
    await expect(submitCheckout({ ...draft, files: [changedFile] }, key)).rejects.toMatchObject({ status: 409 });
    await expect(submitCheckout({ ...draft, customerPhone: "9876543211" }, key)).rejects.toMatchObject({ status: 409 });
    db.prepare("UPDATE orders SET access_token_hash=? WHERE id=?").run(accessTokenHash, first.order.id);
    await expect(submitCheckout(draft, key)).rejects.toMatchObject({ status: 409 });
    await expect(submitCheckout(draft, "malformed")).rejects.toMatchObject({ status: 400 });
  });

  it("rolls back and cleans up a stale price before saving an order", async () => {
    const count = () => db.prepare("SELECT count(*) AS n FROM orders").get();
    const before = count();
    const uploads = path.join(directory, "uploads");
    const folders = fs.readdirSync(uploads);
    await expect(repo.createOrderDb({ ...input(), expectedTotalPaise: 399 })).rejects.toMatchObject({ status: 409 });
    expect(count()).toEqual(before);
    expect(fs.readdirSync(uploads)).toEqual(folders);
    const order = await repo.createOrderDb({ ...input(), expectedTotalPaise: 400 });
    expect(order.totalAmount).toBe(4);
  });

  it("stores all files, ignores client totals, uses server IDs, and never returns the access hash", async () => {
    const submitted = input();
    const order = await repo.createOrderDb(submitted);
    expect(order.totalAmount).toBe(4);
    expect(order.items[0].itemTotal).toBe(4);
    expect(order.items[0].id).not.toBe(submitted.items[0].id);
    expect(order.orderNumber).toMatch(/^VP-\d{8}$/);
    expect(order.pickupPin).toMatch(/^\d{4}$/);
    expect(JSON.stringify(order)).not.toContain(submitted.accessTokenHash);
    expect(await repo.getOrderAccessHashDb(order.id)).toBe(submitted.accessTokenHash);
    expect((await repo.localFileBytes(order.items[0].id))?.bytes.toString()).toBe("server-validated-test-document");
  });

  it("rolls back incomplete orders and removes their uploaded files", async () => {
    const before = fs.readdirSync(path.join(directory, "uploads"));
    const broken = input(); broken.hubId = "nonexistent-hub";
    await expect(repo.createOrderDb(broken)).rejects.toThrow("available print hub");
    expect(fs.readdirSync(path.join(directory, "uploads"))).toEqual(before);
    const missing = input(); missing.files = [];
    await expect(repo.createOrderDb(missing)).rejects.toThrow("matching document");
  });

  it("applies the configured GST without accepting a customer opt-out", async () => {
    const rates = await repo.getRatesDb();
    await repo.saveRatesDb({ ...rates, gstPercent: 18 });
    const order = await repo.createOrderDb(input());
    expect(order.totalAmount).toBe(4.72);
    await repo.saveRatesDb(rates);
  });

  it("rejects order totals outside the same range supported by PostgreSQL", async () => {
    const rates = await repo.getRatesDb();
    await repo.saveRatesDb({ ...rates, bwSingle: 6_000_000 });
    try {
      await expect(repo.createOrderDb(input())).rejects.toThrow("outside the supported range");
    } finally { await repo.saveRatesDb(rates); }
  });

  it("locks recovery persistently and rotates the token only with phone plus PIN", async () => {
    const submitted = input(); const order = await repo.createOrderDb(submitted);
    const replacement = hash("replacement");
    for (let i = 0; i < 5; i++) expect(await repo.recoverOrderAccessDb(order.orderNumber, order.customerPhone, "0000", replacement)).toBeNull();
    expect(await repo.recoverOrderAccessDb(order.orderNumber, order.customerPhone, order.pickupPin, replacement)).toBeNull();
    expect(await repo.getOrderAccessHashDb(order.id)).toBe(submitted.accessTokenHash);
    db.prepare("UPDATE orders SET access_locked_until=? WHERE id=?").run(new Date(Date.now() - 1000).toISOString(), order.id);
    expect((await repo.recoverOrderAccessDb(order.orderNumber, "+91 98765 43210", order.pickupPin, replacement))?.id).toBe(order.id);
    expect(await repo.getOrderAccessHashDb(order.id)).toBe(replacement);
  });

  it("persists rate-limit counts across API calls", async () => {
    const key = hash("test-ip");
    expect(await repo.consumeRateLimitDb(key, "create", 2, 60_000)).toEqual({ allowed: true, retryAfter: 0 });
    expect((await repo.consumeRateLimitDb(key, "create", 2, 60_000)).allowed).toBe(true);
    const blocked = await repo.consumeRateLimitDb(key, "create", 2, 60_000);
    expect(blocked.allowed).toBe(false); expect(blocked.retryAfter).toBeGreaterThan(0);
    expect((await repo.consumeRateLimitDb(key, "recovery", 2, 60_000)).allowed).toBe(true);
  });

  it("finds a legacy-formatted phone order older than the newest 200 orders", async () => {
    const submitted = input(); submitted.customerPhone = "+91 97654 32109";
    const order = await repo.createOrderDb(submitted);
    db.prepare("UPDATE orders SET created_at='2000-01-01 00:00:00' WHERE id=?").run(order.id);
    const unrelated = Array.from({ length: 201 }, () => randomUUID());
    const insert = db.prepare("INSERT INTO orders(id,order_number,pickup_pin,customer_name,customer_phone) VALUES(?,?,'1234','Unrelated','9123456780')");
    db.transaction(() => { for (const id of unrelated) insert.run(id, `fixture-${id}`); })();
    try {
      const found = await repo.lookupOrdersDb({ phone: "09765432109" });
      expect(found.map(row => row.id)).toEqual([order.id]);
      expect(found[0].pickupPin).toBe("");
      expect(found[0].items).toHaveLength(1);
      expect(await repo.lookupOrdersDb({ phone: "97654" })).toEqual([]);
    } finally {
      const remove = db.prepare("DELETE FROM orders WHERE id=?");
      db.transaction(() => { for (const id of unrelated) remove.run(id); })();
    }
  });
});

describe("payment, fulfilment and deletion", () => {
  it("binds one provider order and confirms a captured payment exactly once without regressing fulfilment", async () => {
    const order = await repo.createOrderDb(input());
    await expect(repo.setOrderStatusDb(order.id, "printing")).rejects.toThrow("Payment must be confirmed");
    const providerOrderId = `order_${randomUUID()}`;
    const paymentId = `pay_${randomUUID()}`;
    await repo.attachPaymentOrder(order.id, providerOrderId);
    expect((await repo.attachPaymentOrder(order.id, "order_losing_concurrent_request")).razorpayOrderId).toBe(providerOrderId);
    await expect(repo.confirmPayment(order.id, { method: "razorpay", providerOrderId: "order_wrong", paymentId })).rejects.toThrow("different order");
    await repo.confirmPayment(order.id, { method: "razorpay", providerOrderId, paymentId, eventId: "event_one" });
    await expect(repo.setOrderStatusDb(order.id, "ready")).rejects.toThrow("progress");
    await repo.setOrderStatusDb(order.id, "printing");
    await repo.setOrderStatusDb(order.id, "ready");
    const replay = await repo.confirmPayment(order.id, { method: "razorpay", providerOrderId, paymentId, eventId: "event_one" });
    expect(replay.orderStatus).toBe("ready");
    await expect(repo.confirmPayment(order.id, { method: "manual", paymentId: "another_payment" })).rejects.toThrow("different confirmed payment");
    await expect(repo.setOrderStatusDb(order.id, "collected")).rejects.toThrow("handover code");
    await expect(repo.setOrderStatusDb(order.id, "printing")).rejects.toThrow("progress");

    for (let i = 0; i < 3; i++) expect((await repo.verifyHandoverDb(order.id, "0000")).ok).toBe(false);
    expect(await repo.verifyHandoverDb(order.id, order.pickupPin)).toMatchObject({ ok: false, reason: "locked" });
    db.prepare("UPDATE orders SET otp_locked_until=? WHERE id=?").run(new Date(Date.now() - 1000).toISOString(), order.id);
    const handover = await repo.verifyHandoverDb(order.id, order.pickupPin);
    expect(handover.ok).toBe(true);
    expect(handover.order?.orderStatus).toBe("collected");
    expect(handover.order?.items.every(i => i.isFilePurged && i.storagePath === null)).toBe(true);
    expect(await repo.localFileBytes(order.items[0].id)).toBeNull();
    expect((await repo.confirmPayment(order.id, { method: "razorpay", providerOrderId, paymentId })).orderStatus).toBe("collected");
  });

  it("does not reuse a payment ID across orders", async () => {
    const one = await repo.createOrderDb(input()); const two = await repo.createOrderDb(input());
    await repo.confirmPayment(one.id, { method: "manual", paymentId: "unique-receipt" });
    await expect(repo.confirmPayment(two.id, { method: "manual", paymentId: "unique-receipt" })).rejects.toMatchObject({
      status: 409, message: "This payment is already recorded for another order. Check the payment reference or contact the shop.",
    });
    expect((await repo.getOrderDb(two.id))?.paymentStatus).toBe("pending");
  });

  it("reports a provider order already attached elsewhere without exposing database details", async () => {
    const one = await repo.createOrderDb(input()), two = await repo.createOrderDb(input());
    await repo.attachPaymentOrder(one.id, "provider-used-elsewhere");
    await expect(repo.attachPaymentOrder(two.id, "provider-used-elsewhere")).rejects.toMatchObject({
      status: 409, message: "This payment order is already linked to another order. Refresh the order or contact the shop.",
    });
    expect((await repo.getOrderDb(two.id))?.razorpayOrderId).toBeNull();
  });

  it.each(["unlink", "stat"] as const)("purges the later file in the same order when the first file's %s fails", async failure => {
    const submitted = input(), extraId = randomUUID();
    submitted.items.push({ ...submitted.items[0], id: extraId, fileName: "second.pdf" });
    submitted.files.push({ ...submitted.files[0], itemId: extraId, name: "second.pdf" });
    const order = await repo.createOrderDb(submitted);
    await repo.confirmPayment(order.id, { method: "manual", paymentId: `manual_${randomUUID()}` });
    await repo.setOrderStatusDb(order.id, "printing"); await repo.setOrderStatusDb(order.id, "ready");
    const firstPath = path.join(directory, "uploads", order.items[0].storagePath!);
    const originalUnlink = fs.unlinkSync, originalStat = fs.statSync;
    const denied = Object.assign(new Error("Permission denied"), { code: "EACCES" });
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
      if (failure === "unlink" && String(file) === firstPath) throw denied;
      originalUnlink(file);
    });
    const stat = vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.statSync>[1]) => {
      if (failure === "stat" && String(file) === firstPath) throw denied;
      return originalStat(file, options);
    }) as typeof fs.statSync);
    try {
      const handover = await repo.verifyHandoverDb(order.id, order.pickupPin);
      expect(handover.ok).toBe(true);
      expect(handover.order?.items.map(item => item.isFilePurged)).toEqual([false, true]);
      expect(fs.existsSync(path.join(directory, "uploads", order.items[1].storagePath!))).toBe(false);
      expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 0, failed: 1 });
    } finally { unlink.mockRestore(); stat.mockRestore(); }
    expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 0 });
  });

  it("continues cleanup when an earlier order's document cannot be deleted", async () => {
    const one = await repo.createOrderDb(input()), two = await repo.createOrderDb(input());
    for (const order of [one, two]) {
      await repo.confirmPayment(order.id, { method: "manual", paymentId: `manual_${randomUUID()}` });
      await repo.setOrderStatusDb(order.id, "printing"); await repo.setOrderStatusDb(order.id, "ready");
    }
    const originalUnlink = fs.unlinkSync;
    const unavailable = vi.spyOn(fs, "unlinkSync").mockImplementation(() => { throw new Error("temporarily unavailable"); });
    await repo.verifyHandoverDb(one.id, one.pickupPin); await repo.verifyHandoverDb(two.id, two.pickupPin);
    unavailable.mockRestore();
    const poison = vi.spyOn(fs, "unlinkSync").mockImplementation(file => {
      if (String(file).includes(one.id)) throw new Error("one document remains unavailable");
      originalUnlink(file);
    });
    try {
      expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 1 });
      expect((await repo.getOrderDb(one.id))?.items[0].isFilePurged).toBe(false);
      expect((await repo.getOrderDb(two.id))?.items[0].isFilePurged).toBe(true);
    } finally { poison.mockRestore(); }
    expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 0 });
  });

  it("keeps failed deletions pending and successfully retries them", async () => {
    const order = await repo.createOrderDb(input());
    await repo.confirmPayment(order.id, { method: "manual", paymentId: `manual_${randomUUID()}` });
    await repo.setOrderStatusDb(order.id, "printing"); await repo.setOrderStatusDb(order.id, "ready");
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementation(() => { throw new Error("disk temporarily unavailable"); });
    const handover = await repo.verifyHandoverDb(order.id, order.pickupPin);
    expect(handover.ok).toBe(true);
    expect(handover.order?.items[0].isFilePurged).toBe(false);
    expect(handover.order?.items[0].storagePath).not.toBeNull();
    // Access is denied immediately, even while byte deletion is pending.
    expect(await repo.localFileBytes(order.items[0].id)).toBeNull();
    unlink.mockRestore();
    expect((await repo.purgeExpiredFilesDb()).purged).toBeGreaterThan(0);
    expect((await repo.getOrderDb(order.id))?.items[0].isFilePurged).toBe(true);
  });

  it("rotates persistent failures so later orders are reached after the 100-order batch", async () => {
    const ids = Array.from({ length: 101 }, () => randomUUID());
    const insertOrder = db.prepare("INSERT INTO orders(id,order_number,pickup_pin,customer_name,customer_phone,order_status,created_at) VALUES(?,?,'1234','Cleanup fixture','9123456780','collected',?)");
    const insertItem = db.prepare("INSERT INTO order_items(id,order_id,file_name,file_storage_path) VALUES(?,?,'fixture.pdf',?)");
    db.transaction(() => {
      for (const [index, id] of ids.entries()) {
        insertOrder.run(id, `cleanup-${id}`, index < 100 ? "2000-01-01 00:00:00" : "2001-01-01 00:00:00");
        insertItem.run(randomUUID(), id, `${id}/${index < 100 ? "poison" : "absent"}.pdf`);
      }
    })();
    const originalStat = fs.statSync;
    const stat = vi.spyOn(fs, "statSync").mockImplementation(((file: fs.PathLike, options?: Parameters<typeof fs.statSync>[1]) => {
      if (String(file).endsWith("/poison.pdf")) throw Object.assign(new Error("Unavailable"), { code: "EACCES" });
      return originalStat(file, options);
    }) as typeof fs.statSync);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 0, failed: 100 });
      expect(await repo.purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 99 });
      expect((await repo.getOrderDb(ids[100]))?.items[0].isFilePurged).toBe(true);
    } finally {
      stat.mockRestore(); log.mockRestore();
      const remove = db.prepare("DELETE FROM orders WHERE id=?");
      db.transaction(() => { for (const id of ids) remove.run(id); })();
    }
  });
});

describe("private UPI proofs", () => {
  it("checks access, replaces the linked image and requires the exact reviewed version before approval", async () => {
    const { NextRequest } = await import("next/server");
    const { default: sharp } = await import("sharp");
    const { GET, POST } = await import("@/app/api/orders/upi-proof/route");
    const { POST: verify } = await import("@/app/api/orders/verify-upi/route");
    const { presentOrder } = await import("@/lib/server/http");
    const { purgeUnlinkedProofs } = await import("@/lib/server/upi-proof");
    const { newOrderAccess } = await import("@/lib/server/guard");
    const customer = newOrderAccess();
    const order = await repo.createOrderDb({ ...input(), accessTokenHash: customer.hash });
    const second = await repo.createOrderDb(input());
    const admin = { "x-velox-admin": randomUUID() };
    vi.stubEnv("ADMIN_SECRET", admin["x-velox-admin"]);
    vi.stubEnv("PAYMENTS_PROVIDER", "manual");
    const pass = { "x-velox-order": customer.token };
    const endpoint = "http://localhost/api/orders/upi-proof?orderId=" + order.id;
    const image = await sharp({ create: { width: 180, height: 300, channels: 3, background: "blue" } })
      .withExif({ IFD0: { Artist: "Private name" } }).jpeg().toBuffer();
    const upload = (previous?: string, id = "upi_987654", bytes = image, headers: Record<string, string> = pass) => {
      const body = new FormData();
      body.set("transactionId", id);
      body.set("screenshot", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "private-name.jpg");
      if (previous) body.set("previousVersion", previous);
      return POST(new NextRequest(endpoint, { method: "POST", body, headers }));
    };
    const read = (version: string, headers: Record<string, string> = admin) =>
      GET(new NextRequest(endpoint + "&version=" + version, { headers }));
    const confirm = (proofVersion?: string, orderId = order.id, paymentRef = "UPI:upi_987654") =>
      verify(new NextRequest("http://localhost/api/orders/verify-upi", {
        method: "POST", headers: { ...admin, "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, proofVersion, paymentRef }),
      }));
    expect((await upload(undefined, undefined, image, {})).status).toBe(401);
    expect((await upload(undefined, undefined, image, { "x-velox-order": newOrderAccess().token })).status).toBe(404);
    expect((await upload(undefined, "123")).status).toBe(400);
    expect((await upload(undefined, undefined, Buffer.from("not a jpeg"))).status).toBe(415);
    expect((await upload(undefined, undefined, image.subarray(0, 40))).status).toBe(400);
    expect((await upload(undefined, undefined, Buffer.alloc(4 * 1024 * 1024 + 1))).status).toBe(413);
    const attempts = await Promise.all([upload(), upload()]);
    expect(attempts.map(response => response.status).sort()).toEqual([200, 409]);
    const proof = await attempts.find(response => response.ok)!.json();
    expect(proof.transactionId).toBe("UPI_987654");
    const pending = (await repo.getOrderDb(order.id))!;
    expect(presentOrder(pending)).toMatchObject({ upiProof: proof, paymentStatus: "pending", paymentRef: null, paymentId: null });
    await expect(repo.setOrderStatusDb(order.id, "printing")).rejects.toMatchObject({ status: 409 });
    expect((await read(proof.version, {})).status).toBe(401);
    expect((await read(proof.version, pass)).status).toBe(401);
    const downloaded = await read(proof.version);
    expect(downloaded.headers.get("Cache-Control")).toContain("no-store");
    const metadata = await sharp(Buffer.from(await downloaded.arrayBuffer())).metadata();
    expect(metadata).toMatchObject({ format: "jpeg", width: 180, height: 300 });
    expect(metadata.exif).toBeUndefined();
    const folder = path.join(directory, "upi-proofs");
    const current = () => fs.readdirSync(folder);
    expect(current()).toEqual([order.id + "_" + proof.version + ".jpg"]);
    const replacement = await (await upload(proof.version)).json();
    expect(replacement.version).not.toBe(proof.version);
    expect((await read(proof.version)).status).toBe(409);
    expect((await confirm()).status).toBe(409);
    expect((await confirm(proof.version)).status).toBe(409);
    expect((await confirm(replacement.version, order.id, "UPI:DIFFERENT")).status).toBe(409);
    await expect(repo.confirmPayment(order.id, { paymentId: "UPI:OLD", method: "manual", expectedRef: pending.paymentRef }))
      .rejects.toMatchObject({ status: 409 });
    expect(current()).toEqual([order.id + "_" + replacement.version + ".jpg"]);
    fs.writeFileSync(path.join(folder, order.id + "_" + proof.version + ".jpg"), image);
    for (const key of current()) fs.utimesSync(path.join(folder, key), 1, 1);
    expect(await purgeUnlinkedProofs()).toBe(0);
    expect(current()).toEqual([order.id + "_" + replacement.version + ".jpg"]);
    const response = await confirm(replacement.version);
    expect(await response.json()).toMatchObject({ paymentId: "UPI:UPI_987654", paymentStatus: "paid", orderStatus: "queued" });
    expect((await confirm(replacement.version)).status).toBe(409);
    expect((await read(replacement.version)).status).toBe(409);
    expect(current()).toHaveLength(0);
    expect((await upload()).status).toBe(409);
    expect((await confirm(undefined, second.id, "UPI:UPI_987654")).status).toBe(409);
    expect((await repo.getOrderDb(second.id))?.paymentStatus).toBe("pending");
  });
});

describe("UPI reference reuse", () => {
  async function operator() {
    const { NextRequest } = await import("next/server");
    const { POST: verify } = await import("@/app/api/orders/verify-upi/route");
    const secret = randomUUID();
    vi.stubEnv("ADMIN_SECRET", secret);
    vi.stubEnv("PAYMENTS_PROVIDER", "manual");
    return (orderId: string, paymentRef: string, proofVersion?: string) =>
      verify(new NextRequest("http://localhost/api/orders/verify-upi", {
        method: "POST", headers: { "x-velox-admin": secret, "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, paymentRef, proofVersion }),
      }));
  }

  it.each([
    ["spaces", "411100000001", "4111 0000 0001"],
    ["hyphens", "411100000002", "4111-0000-0002"],
    ["a pasted dash or invisible character", "411100000003", "4111\u20130000\u200b0003"],
    ["a repeated UPI: label", "411100000004", "upi: 411100000004"],
    ["separators on the first entry only", "4111 0000-0005", "411100000005"],
  ])("rejects a transfer already used on another order despite %s", async (_, used, retyped) => {
    const confirm = await operator();
    const first = await repo.createOrderDb(input());
    const second = await repo.createOrderDb(input());
    expect((await confirm(first.id, "UPI:" + used)).status).toBe(200);
    expect((await confirm(second.id, "UPI:" + retyped)).status).toBe(409);
    expect((await repo.getOrderDb(second.id))?.paymentStatus).toBe("pending");
    expect((await confirm(second.id, "UPI:9" + used)).status).toBe(200);
  });

  it("matches a retyped reference against a customer proof containing hyphens", async () => {
    const confirm = await operator();
    const first = await repo.createOrderDb(input());
    const second = await repo.createOrderDb(input());
    const version = "a".repeat(32);
    expect(await repo.saveProofReference(first.id, null, `upi-proof-v1:${version}:AXIS-4222-0001`)).toBe(true);
    expect((await confirm(first.id, "UPI:AXIS-4222-0001", version)).status).toBe(200);
    expect((await confirm(second.id, "UPI:axis 4222 0001")).status).toBe(409);
    expect((await repo.getOrderDb(second.id))?.paymentStatus).toBe("pending");
  });

  it("rejects a reference made only of separators", async () => {
    const confirm = await operator();
    const order = await repo.createOrderDb(input());
    expect((await confirm(order.id, "UPI:-- - --")).status).toBe(400);
    expect((await repo.getOrderDb(order.id))?.paymentStatus).toBe("pending");
  });
});
