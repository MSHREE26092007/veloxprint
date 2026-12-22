import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type DatabaseError = { message: string; code: string };
type DeleteMode = "error" | "omitted-present" | "omitted-missing" | "existence-error";

const state = vi.hoisted(() => ({
  orders: [] as Row[],
  items: [] as Row[],
  objects: new Set<string>(),
  deletion: new Map<string, DeleteMode>(),
  failedUpdates: new Set<string>(),
  rpcError: null as DatabaseError | null,
  removeCalls: [] as string[],
  versioning: undefined as "DISABLED" | "ENABLED" | "SUSPENDED" | undefined,
  itemResponseCap: 1000,
  ignoreItemCursor: false,
  itemPageSizes: [] as number[],
}));

vi.mock("@/lib/supabase/server", () => {
  class Query {
    private filters: ((row: Row) => boolean)[] = [];
    private sorting: { column: string; ascending: boolean; nullsFirst: boolean }[] = [];
    private maximum = Infinity;
    private patch: Row | null = null;
    constructor(private table: string) {}
    select() { return this; }
    update(patch: Row) { this.patch = patch; return this; }
    is(column: string, value: null) { return this.eq(column, value); }
    eq(column: string, value: unknown) {
      this.filters.push(column === "order_items.is_file_purged"
        ? row => state.items.some(item => item.order_id === row.id && item.is_file_purged === value)
        : row => row[column] === value);
      return this;
    }
    in(column: string, values: unknown[]) { this.filters.push(row => values.includes(row[column])); return this; }
    gt(column: string, value: string) {
      if (this.table !== "order_items" || !state.ignoreItemCursor) this.filters.push(row => String(row[column]) > value);
      return this;
    }
    order(column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) {
      this.sorting.push({ column, ascending: options?.ascending ?? true, nullsFirst: options?.nullsFirst ?? false });
      return this;
    }
    limit(maximum: number) { this.maximum = maximum; return this; }
    private execute() {
      const source: Row[] = this.table === "orders" ? state.orders : this.table === "order_items" ? state.items
        : this.table === "print_hubs" ? [{ id: "shop", name: "Print Shop", is_active: true, store_status: "open" }]
          : [{ id: 1, bw_single: 2, bw_double: 1.5, color_single: 10, color_double: 8, a3_multiplier: 2, glossy_per_page: 25, binding_spiral: 30, binding_soft: 50, lamination_per_sheet: 20, delivery_fee: 25, gst_percent: 0 }];
      const filtered = source.filter(row => this.filters.every(filter => filter(row)));
      if (this.patch) {
        if (this.table === "order_items" && filtered.some(row => state.failedUpdates.has(String(row.id)))) {
          return { data: null, error: { code: "08006", message: "Connection interrupted" } };
        }
        for (const row of filtered) Object.assign(row, this.patch);
      }
      filtered.sort((left, right) => {
        for (const { column, ascending, nullsFirst } of this.sorting) {
          const a = left[column], b = right[column];
          if (a === b) continue;
          if (a == null) return nullsFirst ? -1 : 1;
          if (b == null) return nullsFirst ? 1 : -1;
          const comparison = String(a).localeCompare(String(b));
          if (comparison) return ascending ? comparison : -comparison;
        }
        return 0;
      });
      const data = filtered.slice(0, this.table === "order_items" ? Math.min(this.maximum, state.itemResponseCap) : this.maximum);
      if (this.table === "order_items" && !this.patch) state.itemPageSizes.push(data.length);
      return { data, error: null };
    }
    async maybeSingle() {
      const response = this.execute();
      return { ...response, data: response.data?.[0] ?? null };
    }
    async single() { return this.maybeSingle(); }
    then(resolve: (value: ReturnType<Query["execute"]>) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve(this.execute()).then(resolve, reject);
    }
  }
  return {
    isSupabaseConfigured: true,
    createServiceSupabase: async () => ({
      from: (table: string) => new Query(table),
      rpc: async (name: string) => ({ data: name === "velox_schema_version" ? 3 : null, error: state.rpcError }),
      storage: {
        getBucket: async () => ({ data: { id: "print-documents", public: false, versioning_status: state.versioning }, error: null }),
        from: () => ({
        async remove(paths: string[]) {
          state.removeCalls.push(...paths);
          if (paths.some(path => state.deletion.get(path) === "error")) {
            return { data: null, error: { message: "Object temporarily unavailable" } };
          }
          const deleted = [];
          for (const path of paths) {
            const mode = state.deletion.get(path);
            if (mode === "omitted-present" || mode === "existence-error") continue;
            if (state.objects.delete(path) && mode !== "omitted-missing") deleted.push({ name: path });
          }
          return { data: deleted, error: null };
        },
        async exists(path: string) {
          if (state.deletion.get(path) === "existence-error") throw new Error("Storage metadata unavailable");
          return { data: state.objects.has(path), error: state.objects.has(path) ? null : { code: "NoSuchKey", status: 404 } };
        },
      }) },
    }),
  };
});

import { saveProofReference, attachPaymentOrder, checkBackendHealthDb, confirmPayment, getOrderDb, listOrdersDb, lookupOrdersDb, purgeExpiredFilesDb, purgeOrderDb } from "@/lib/server/repository";
import { ApiError } from "@/lib/server/http";

function order(options: { phone?: string; createdAt?: string; files?: number } = {}) {
  const id = randomUUID();
  const row: Row = {
    id, order_number: `VP-${id}`, pickup_pin: "1234", customer_name: "Storage fixture",
    customer_phone: options.phone ?? "9876543210", hub_id: "shop", print_hubs: { name: "Print Shop" },
    fulfillment_type: "pickup", delivery_address: null, total_amount: 4, payment_status: "paid",
    payment_ref: null, order_status: "collected", created_at: options.createdAt ?? new Date().toISOString(),
    purge_attempted_at: null,
  };
  const items = Array.from({ length: options.files ?? 1 }, (_, index) => {
    const item = {
      id: randomUUID(), order_id: id, file_name: `${index}.pdf`, file_storage_path: `${id}/${index}.pdf`,
      detected_pages: 2, page_range: "all", billable_pages: 2, color_mode: "bw", sides: "single",
      paper_type: "A4-75", orientation: "auto", binding: "loose", copies: 1, item_total: 4, is_file_purged: false,
      created_at: new Date(index * 1000).toISOString(),
    };
    state.objects.add(item.file_storage_path);
    return item;
  });
  state.orders.push(row); state.items.push(...items);
  return { id, row, items };
}

beforeEach(() => {
  state.orders = []; state.items = []; state.objects.clear(); state.deletion.clear();
  state.failedUpdates.clear(); state.rpcError = null; state.removeCalls = [];
  state.versioning = undefined;
  state.itemResponseCap = 1000; state.ignoreItemCursor = false; state.itemPageSizes = [];
});
afterEach(() => { vi.restoreAllMocks(); });

describe("Supabase phone lookup", () => {
  it("finds older matches before applying the result limit and keeps PINs private", async () => {
    const target = order({ phone: "+91 97654 32109", createdAt: "2000-01-01T00:00:00.000Z" });
    for (let i = 0; i < 201; i++) order({ phone: "9123456780", createdAt: "2020-01-01T00:00:00.000Z", files: 0 });
    const found = await lookupOrdersDb({ phone: "09765432109" });
    expect(found.map(row => row.id)).toEqual([target.id]);
    expect(found[0].pickupPin).toBe("");
    expect(found[0].items.map(item => item.id)).toEqual(target.items.map(item => item.id));
    expect(await lookupOrdersDb({ phone: "97654" })).toEqual([]);
  });
});

describe("Supabase document pagination", () => {
  it.each([1000, 37])("loads more than 1000 documents with a server response cap of %i", async cap => {
    state.itemResponseCap = cap;
    const expected = Array.from({ length: 60 }, () => order({ files: 20 }));
    const loaded = await listOrdersDb();
    const allItems = loaded.flatMap(saved => saved.items);
    expect(allItems).toHaveLength(1200);
    expect(new Set(allItems.map(item => item.id)).size).toBe(1200);
    for (const saved of expected) {
      expect(loaded.find(candidate => candidate.id === saved.id)?.items.map(item => item.id)).toEqual(saved.items.map(item => item.id));
    }
    expect(state.itemPageSizes.at(-1)).toBe(0);
  });

  it("keeps single-order documents complete and in creation order with a very small cap", async () => {
    state.itemResponseCap = 3;
    const saved = order({ files: 20 });
    order({ files: 20 });
    expect((await getOrderDb(saved.id))?.items.map(item => item.id)).toEqual(saved.items.map(item => item.id));
    expect(state.itemPageSizes.at(-1)).toBe(0);
  });

  it("fails promptly instead of looping or returning duplicates when the server ignores the cursor", async () => {
    state.itemResponseCap = 2; state.ignoreItemCursor = true;
    const saved = order({ files: 3 });
    await expect(getOrderDb(saved.id)).rejects.toThrow("did not advance safely");
    expect(state.itemPageSizes).toEqual([2, 2]);
  });
});

describe("Supabase cleanup retries", () => {
  it("attempts every document in an order after an earlier deletion fails", async () => {
    const saved = order({ files: 2 });
    const [first, second] = saved.items.map(item => item.file_storage_path);
    state.deletion.set(first, "error");
    await expect(purgeOrderDb(saved.id)).rejects.toThrow("Retry cleanup");
    expect(state.removeCalls).toEqual([first, second]);
    expect((await getOrderDb(saved.id))?.items.map(item => item.isFilePurged)).toEqual([false, true]);
    expect(state.objects.has(first)).toBe(true); expect(state.objects.has(second)).toBe(false);
    state.deletion.clear();
    expect(await purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 0 });
  });

  it.each(["omitted-present", "existence-error"] as const)("retains a document when delete omitted it and verification reports %s", async mode => {
    const saved = order({ files: 2 });
    state.deletion.set(saved.items[0].file_storage_path, mode);
    await expect(purgeOrderDb(saved.id)).rejects.toThrow("Retry cleanup");
    expect((await getOrderDb(saved.id))?.items.map(item => item.isFilePurged)).toEqual([false, true]);
    expect(state.objects.has(saved.items[0].file_storage_path)).toBe(true);
  });

  it("accepts an omitted deletion only after confirming the object is missing", async () => {
    const saved = order();
    state.deletion.set(saved.items[0].file_storage_path, "omitted-missing");
    await purgeOrderDb(saved.id);
    expect((await getOrderDb(saved.id))?.items[0]).toMatchObject({ isFilePurged: true, storagePath: null });
  });

  it("can retry after byte deletion succeeded but its database update failed", async () => {
    const saved = order();
    state.failedUpdates.add(saved.items[0].id);
    await expect(purgeOrderDb(saved.id)).rejects.toThrow("Retry cleanup");
    expect(state.objects.size).toBe(0);
    expect((await getOrderDb(saved.id))?.items[0].isFilePurged).toBe(false);
    state.failedUpdates.clear();
    await purgeOrderDb(saved.id);
    expect((await getOrderDb(saved.id))?.items[0].isFilePurged).toBe(true);
  });

  it("reaches untried orders after the first 100 persistent failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let index = 0; index < 100; index++) {
      const saved = order({ createdAt: "2000-01-01T00:00:00.000Z" });
      state.deletion.set(saved.items[0].file_storage_path, "error");
    }
    const later = order({ createdAt: "2001-01-01T00:00:00.000Z" });
    expect(await purgeExpiredFilesDb()).toEqual({ purged: 0, failed: 100 });
    expect(await purgeExpiredFilesDb()).toEqual({ purged: 1, failed: 99 });
    expect((await getOrderDb(later.id))?.items[0].isFilePurged).toBe(true);
  });
});

describe("safe PostgreSQL constraint responses", () => {
  it.each(["23505", "23503", "23514", "23502", "23P01"])("maps %s to a sanitized actionable conflict", async code => {
    state.rpcError = { code, message: "constraint orders_payment_id_idx rejected secret-order-id, private@example.test, secret-document-path" };
    let caught: unknown;
    try { await attachPaymentOrder("secret-order-id", "secret-provider-id"); } catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(ApiError);
    expect(caught).toMatchObject({ status: 409 });
    const message = (caught as Error).message;
    expect(message).not.toMatch(/secret|orders_payment_id_idx|private@example/);
    expect(message).toMatch(/Refresh|Check/);
  });

  it("explains a reused payment without disclosing its value", async () => {
    state.rpcError = { code: "23505", message: "payment_id=private-payment-reference already exists" };
    await expect(confirmPayment("order", { paymentId: "private-payment-reference", method: "manual" })).rejects.toMatchObject({
      status: 409, message: "This payment is already recorded for another order. Check the payment reference or contact the shop.",
    });
  });

  it("keeps transport failures distinct from client-resolvable conflicts", async () => {
    state.rpcError = { code: "08006", message: "Connection failed" };
    await expect(attachPaymentOrder("order", "provider")).rejects.not.toBeInstanceOf(ApiError);
  });
});

describe("Storage deletion readiness", () => {
  it.each(["ENABLED", "SUSPENDED"] as const)("rejects %s bucket versioning because previous file versions remain", async versioning => {
    state.versioning = versioning;
    const health = await checkBackendHealthDb();
    expect(health.ok).toBe(false);
    expect(health.problems).toContain("Use an unversioned print-documents bucket. Enabled or suspended versioning retains deleted document versions.");
  });

  it.each(["DISABLED", undefined] as const)("allows %s versioning metadata for unversioned or older Storage deployments", async versioning => {
    state.versioning = versioning;
    expect(await checkBackendHealthDb()).toEqual({ ok: true, problems: [] });
  });
});

it("compares the submitted proof before changing a pending Supabase order", async () => {
  const { row, id } = order();
  Object.assign(row, { order_status: "queued", payment_status: "pending", razorpay_order_id: null });
  const ref = "upi-proof-v1:" + "a".repeat(32) + ":987654321098";
  const updated = ref.replace("aaa", "bbb");
  expect(await saveProofReference(id, null, ref)).toBe(true);
  expect(await saveProofReference(id, null, updated)).toBe(false);
  expect(await saveProofReference(id, ref, updated)).toBe(true);
  const payment = { method: "manual" as const, paymentId: "UPI:987654321098" };
  await expect(confirmPayment(id, { ...payment, expectedRef: ref })).rejects.toMatchObject({ status: 409 });
  expect(row).toMatchObject({ payment_status: "pending", payment_ref: updated });
  await expect(confirmPayment(id, { ...payment, expectedRef: updated })).resolves.toMatchObject({
    paymentStatus: "paid", paymentId: payment.paymentId, paymentRef: payment.paymentId, paymentMethod: "manual",
  });
  expect(await saveProofReference(id, updated, ref)).toBe(false);
});

it("verifies ambiguous screenshot removals against private Supabase storage", async () => {
  const { discardProof } = await import("@/lib/server/upi-proof");
  const { id } = order();
  const version = "a".repeat(32);
  const key = "upi-proofs/" + id + "_" + version + ".jpg";
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  state.objects.add(key);
  state.deletion.set(key, "omitted-present");
  expect(await discardProof(id, version)).toBe(false);
  expect(errors).toHaveBeenCalledTimes(1);
  state.deletion.set(key, "omitted-missing");
  expect(await discardProof(id, version)).toBe(true);
  expect(state.objects.has(key)).toBe(false);
});
