import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { CreateInput } from "@/lib/server/repository";

const state = vi.hoisted(() => ({
  mode: "success" as "success" | "transport-error" | "rejected",
  failingReads: 0,
  storedHash: null as string | null,
  order: null as Record<string, unknown> | null,
  items: [] as Record<string, unknown>[],
  remove: vi.fn(async (paths: string[]) => ({ data: paths, error: null })),
}));

vi.mock("@/lib/supabase/server", () => {
  function result(data: unknown, error: { message: string; code: string } | null = null) {
    let current = data;
    const response = () => ({ data: current, error });
    return {
      select() { return this; }, eq() { return this; }, in() { return this; },
      order(column: string) {
        if (Array.isArray(current)) current = [...current].sort((a, b) => String(a[column]).localeCompare(String(b[column])));
        return this;
      },
      gt(column: string, value: string) {
        if (Array.isArray(current)) current = current.filter(item => String(item[column]) > value);
        return this;
      },
      limit(maximum: number) { if (Array.isArray(current)) current = current.slice(0, maximum); return this; },
      maybeSingle: async () => response(), single: async () => response(),
      then(resolve: (value: ReturnType<typeof response>) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(response()).then(resolve, reject);
      },
    };
  }
  return {
    isSupabaseConfigured: true,
    createServiceSupabase: async () => ({
      from(table: string) {
        if (table === "print_hubs") return result([{ id: "real-hub", name: "Print Shop", address: "1 Main Street", is_active: true, store_status: "open", avg_wait_mins: 10 }]);
        if (table === "rate_settings") return result({ bw_single: 2, bw_double: 1.5, color_single: 10, color_double: 8, a3_multiplier: 2, glossy_per_page: 25, binding_spiral: 30, binding_soft: 50, lamination_per_sheet: 20, delivery_fee: 25, gst_percent: 0 });
        if (table === "order_items") return result(state.items);
        if (table === "orders") {
          if (state.failingReads > 0) { state.failingReads--; return result(null, { code: "", message: "Connection closed" }); }
          return result(state.order);
        }
        throw new Error("Unexpected test table " + table);
      },
      async rpc(name: string, args: { p_order: Record<string, unknown>; p_items: Record<string, unknown>[] }) {
        if (name !== "velox_create_order") throw new Error("Unexpected RPC " + name);
        if (state.mode === "rejected") return { data: null, error: { code: "P0001", message: "Select an available print hub" } };
        state.order = {
          ...args.p_order, access_token_hash: state.storedHash ?? args.p_order.access_token_hash,
          created_at: new Date().toISOString(), print_hubs: { name: "Print Shop" }, payment_ref: null,
        };
        state.items = args.p_items;
        return state.mode === "transport-error"
          ? { data: null, error: { code: "", message: "Connection closed after commit" } }
          : { data: args.p_order.id, error: null };
      },
      storage: { from: () => ({ upload: async () => ({ data: {}, error: null }), remove: state.remove }) },
    }),
  };
});

import { createOrderDb } from "@/lib/server/repository";

function input(): CreateInput {
  const id = randomUUID();
  return {
    accessTokenHash: "a".repeat(64), customerName: "Test Customer", customerPhone: "9876543210",
    fulfillmentType: "pickup", deliveryAddress: null, hubId: "real-hub",
    items: [{ id, fileName: "test.pdf", detectedPages: 2, billablePages: 2, pageRange: "all", colorMode: "bw", sides: "single", paperType: "A4-75", binding: "loose", orientation: "auto", copies: 1, itemTotal: 0 }],
    files: [{ itemId: id, name: "test.pdf", bytes: Buffer.from("server-validated-document") }],
  };
}

beforeEach(() => {
  state.mode = "success"; state.failingReads = 0; state.storedHash = null;
  state.order = null; state.items = []; state.remove.mockClear();
});

describe("order creation under ambiguous Supabase responses", () => {
  it("returns the original Supabase pass when the same checkout is retried with new item IDs", async () => {
    const { submitCheckout } = await import("../server/checkout");
    const first = await submitCheckout(input(), "f".repeat(64));
    const second = await submitCheckout(input(), "f".repeat(64));
    expect(second.replay).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.token).toBe(first.token);
    expect(state.remove).not.toHaveBeenCalled();
  });

  it("rejects a stale reviewed price before committing to Supabase", async () => {
    await expect(createOrderDb({ ...input(), expectedTotalPaise: 401 })).rejects.toMatchObject({ status: 409 });
    expect(state.order).toBeNull();
    expect(state.remove).not.toHaveBeenCalled();
    expect((await createOrderDb({ ...input(), expectedTotalPaise: 400 })).totalAmount).toBe(4);
  });

  it("recovers the committed order and its pickup pass after a lost transaction response", async () => {
    state.mode = "transport-error";
    const order = await createOrderDb(input());
    expect(order.id).toBe(state.order?.id);
    expect(order.pickupPin).toMatch(/^\d{4}$/);
    expect(order.items).toHaveLength(1);
    expect(state.remove).not.toHaveBeenCalled();
  });

  it("recovers after the transaction succeeded but the initial read failed", async () => {
    state.failingReads = 1;
    const order = await createOrderDb(input());
    expect(order.id).toBe(state.order?.id);
    expect(state.remove).not.toHaveBeenCalled();
  });

  it("retains documents when the transaction status cannot be established", async () => {
    state.mode = "transport-error"; state.failingReads = 10;
    await expect(createOrderDb(input())).rejects.toThrow("Connection closed");
    expect(state.remove).not.toHaveBeenCalled();
  });

  it("never returns a recovered order with a different capability hash", async () => {
    state.mode = "transport-error"; state.storedHash = "b".repeat(64);
    await expect(createOrderDb(input())).rejects.toThrow("Connection closed");
    expect(state.remove).not.toHaveBeenCalled();
  });

  it("removes staged uploads after an explicit database transaction rejection", async () => {
    state.mode = "rejected";
    await expect(createOrderDb(input())).rejects.toThrow("available print hub");
    expect(state.order).toBeNull();
    expect(state.remove).toHaveBeenCalledTimes(1);
    expect(state.remove.mock.calls[0][0]).toHaveLength(1);
  });
});
