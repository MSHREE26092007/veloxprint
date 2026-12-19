import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("window", { dispatchEvent: vi.fn() });
});
afterEach(() => vi.unstubAllGlobals());

describe("private browser order access", () => {
  it("clears customer data and in-memory passes without logging out the operator", async () => {
    const api = await import("../api");
    api.setAdminSecret("terminal-secret");
    const keys = ["velox_phone", "velox_name", "velox_location", "velox_hub", "velox_last_order"];
    keys.forEach(key => localStorage.setItem(key, "saved"));
    localStorage.setItem("unrelated", "keep");
    const order = { id: "id", orderNumber: "VP-12345678", createdAt: "today", token: "x".repeat(43) };
    localStorage.setItem("velox_order_access_v1", JSON.stringify([order]));
    expect(api.savedOrderAccess()).toHaveLength(1);
    expect(api.clearCustomerData()).toBe(true);
    expect(api.savedOrderAccess()).toEqual([]);
    expect(api.orderAccessHeaders(order.id)).toEqual({});
    for (const key of keys) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem("unrelated")).toBe("keep");
    expect(api.getAdminSecret()).toBe("terminal-secret");
  });

  it("authenticates operator reads and keeps the terminal key out of persistent storage", async () => {
    const api = await import("../api");
    const request = vi.fn().mockResolvedValue(Response.json([])); vi.stubGlobal("fetch", request);
    api.setAdminSecret("terminal-secret"); await api.fetchOrders();
    expect(request).toHaveBeenCalledWith("/api/orders", expect.objectContaining({ headers: { "x-velox-admin": "terminal-secret" } }));
    expect(localStorage.getItem("velox_admin_secret")).toBeNull();
    expect(sessionStorage.getItem("velox_admin_secret")).toBe("terminal-secret");
  });
  it("saves a recovered credential for both the order id and number", async () => {
    const api = await import("../api");
    const order = { id: "private-id", orderNumber: "VP-AB12CD34", createdAt: "2026-12-15T08:00:00Z", accessToken: "a".repeat(64) };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(order)));
    await api.recoverOrderAccess(order.orderNumber, "9876543210", "1234");
    expect(api.orderAccessHeaders(order.id)).toEqual({ "x-velox-order": order.accessToken });
    expect(api.orderAccessHeaders(order.orderNumber)).toEqual({ "x-velox-order": order.accessToken });
    expect(api.orderAccessHeaders("someone-else")).toEqual({});
  });
  it("attaches the saved credential for normalized order numbers and UUIDs", async () => {
    const api = await import("../api");
    const order = { id: "123e4567-e89b-42d3-a456-426614174abc", orderNumber: "VP-12345678", createdAt: "2026-12-15T08:00:00Z", accessToken: "b".repeat(64) };
    const request = vi.fn().mockImplementation(() => Promise.resolve(Response.json(order)));
    vi.stubGlobal("fetch", request);
    await api.recoverOrderAccess("vp-12345678", "9876543210", "1234");
    for (const key of ["vp-12345678", "  #vp-12345678  ", "12345678", order.id.toUpperCase(), `  ${order.id}  `]) {
      expect(api.orderAccessHeaders(key)).toEqual({ "x-velox-order": order.accessToken });
      await api.fetchOrder(key);
      expect(request).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ headers: { "x-velox-order": order.accessToken } }));
    }
  });
  it("never uses a phone-only server lookup for customer history", async () => {
    const api = await import("../api");
    const request = vi.fn(); vi.stubGlobal("fetch", request);
    expect(await api.fetchMyOrders("9876543210")).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });
  it("keeps operator search authenticated for normalized phone and order numbers", async () => {
    const api = await import("../api");
    api.setAdminSecret("shop-key");
    const request = vi.fn().mockImplementation(() => Promise.resolve(Response.json([]))); vi.stubGlobal("fetch", request);
    await api.searchOperatorOrders("+91 98765 43210");
    expect(request).toHaveBeenLastCalledWith("/api/orders?phone=9876543210", expect.objectContaining({ headers: { "x-velox-admin": "shop-key" } }));
    await api.searchOperatorOrders("12345678");
    expect(request).toHaveBeenLastCalledWith("/api/orders?number=VP-12345678", expect.objectContaining({ headers: { "x-velox-admin": "shop-key" } }));
  });
  it("loads saved history with bounded requests while retaining successful orders", async () => {
    const api = await import("../api");
    const saved = Array.from({ length: 12 }, (_, i) => ({ id: `id-${i}`, orderNumber: `VP-${String(i).padStart(8, "0")}`, token: "x".repeat(43), createdAt: "2026-12-15T08:00:00Z" }));
    localStorage.setItem("velox_order_access_v1", JSON.stringify(saved));
    let active = 0; let peak = 0;
    const request = vi.fn(async (url: string) => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      const number = new URL(url, "http://localhost").searchParams.get("id");
      const order = saved.find(value => value.orderNumber === number)!;
      return order.id === "id-0" ? Response.json({ error: "Expired pass" }, { status: 401 }) : Response.json({ ...order, customerPhone: "9876543210" });
    });
    vi.stubGlobal("fetch", request);
    const orders = await api.fetchMyOrders();
    expect(request).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(4);
    expect(orders).toHaveLength(11);
    expect(orders.some(order => order.id === "id-0")).toBe(false);
  });
});
