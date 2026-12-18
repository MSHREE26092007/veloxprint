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
