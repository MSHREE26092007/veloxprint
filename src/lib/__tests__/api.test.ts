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
    for (const key of ["vp-12345678", "  #vp-12345678  ", order.id.toUpperCase(), `  ${order.id}  `]) {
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
});
