import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const secret = "operator-for-shop-publication-tests-only";
const initial = {
  id: "10303b4f-8739-481b-8332-50f380323c86", name: "City Print", address: "15 Main Street",
  store_status: "closed", is_active: false, avg_wait_mins: 0, latitude: null, longitude: null,
};
const activate = { id: initial.id, store_status: "open", is_active: true };
let row = { ...initial };
let writes: unknown[];
let revert: boolean;

function request(body: object, method = "PATCH", key = secret) {
  return new NextRequest("http://localhost/api/hubs", {
    method, headers: { "Content-Type": "application/json", "x-velox-admin": key }, body: JSON.stringify(body),
  });
}

// Exercise the actual Supabase SDK. Only replace the PostgREST transport.
beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture");
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture");
  vi.stubEnv("ADMIN_SECRET", secret);
  row = { ...initial };
  writes = [];
  revert = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    expect(url.pathname).toBe("/rest/v1/print_hubs");
    const params = url.searchParams;
    const match = ["id", "is_active", "store_status", "name"].every(key =>
      !params.has(key) || params.get(key) === "eq." + row[key as keyof typeof row]);
    if (req.method === "PATCH") {
      expect(params.get("id")).toBe("eq." + initial.id);
      const patch = await req.json();
      writes.push(patch);
      if (match) Object.assign(row, patch);
    } else expect(req.method).toBe("GET");
    const result = match ? [{ ...row }] : [];
    if (revert && req.method === "PATCH") row = { ...initial };
    return Response.json(req.headers.get("accept")?.includes("object+json") ? result[0] ?? null : result);
  });
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("publishing an existing shop", () => {
  it("writes both flags together and shows the same shop after a separate customer read", async () => {
    const { PATCH } = await import("@/app/api/hubs/route");
    const { listHubs } = await import("../server/repository");
    expect(await listHubs()).toEqual([]);
    expect((await PATCH(request(activate))).status).toBe(200);
    expect(writes).toEqual([{ is_active: true, store_status: "open" }]);
    expect(await listHubs()).toEqual([{ ...initial, ...activate }]);
  });
  it("updates details and availability on the existing ID without an insert", async () => {
    const { PUT } = await import("@/app/api/hubs/route");
    const shop = { ...initial, ...activate, name: "City Press" };
    const response = await PUT(request(shop, "PUT"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(shop);
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toHaveProperty("id");
  });
  it("rejects contradictory hidden and open values instead of reporting success", async () => {
    const { PUT } = await import("@/app/api/hubs/route");
    expect((await PUT(request({ ...initial, store_status: "open" }, "PUT"))).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it("does not publish private shops through an implicit toggle or unauthorized request", async () => {
    const { PATCH } = await import("@/app/api/hubs/route");
    expect((await PATCH(request(activate, "PATCH", "invalid"))).status).toBe(401);
    expect((await PATCH(request({ id: initial.id, store_status: "open" }))).status).toBe(409);
    expect(writes).toEqual([]);
  });
  it("fails if the public query cannot confirm the committed change", async () => {
    revert = true;
    const { PATCH } = await import("@/app/api/hubs/route");
    expect((await PATCH(request(activate))).status).toBe(409);
  });
});
