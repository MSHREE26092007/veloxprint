import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Order } from "@/types/print";

vi.mock("../server/guard", () => ({ isOperatorAuthorized: vi.fn() }));
vi.mock("../server/repository", () => ({ getOrderDb: vi.fn(), purgeOrderDb: vi.fn(), setOrderStatusDb: vi.fn() }));
import { isOperatorAuthorized } from "../server/guard";
import { getOrderDb, purgeOrderDb, setOrderStatusDb } from "../server/repository";
import { POST as purge } from "@/app/api/orders/purge/route";
import { PATCH as status } from "@/app/api/orders/status/route";

function request(body: unknown, method = "POST") {
  return new NextRequest("http://localhost/api/orders/test", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
const legacyOrder = { id: "legacy-id", orderNumber: "VP-1234", pickupPin: "1234", orderStatus: "collected", items: [] } as unknown as Order;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isOperatorAuthorized).mockReturnValue(true);
  vi.mocked(getOrderDb).mockResolvedValue(legacyOrder);
  vi.mocked(purgeOrderDb).mockResolvedValue(undefined);
});

describe("operator order mutation boundaries", () => {
  it("lets staff retry document cleanup on collected legacy orders without a newer PIN audit timestamp", async () => {
    const response = await purge(request({ orderId: legacyOrder.id }));
    expect(response.status).toBe(200);
    expect(purgeOrderDb).toHaveBeenCalledWith(legacyOrder.id);
    expect((await response.json()).order.pickupPin).toBe("");
  });
  it("still rejects deletion before collection", async () => {
    vi.mocked(getOrderDb).mockResolvedValue({ ...legacyOrder, orderStatus: "ready" });
    expect((await purge(request({ orderId: legacyOrder.id }))).status).toBe(409);
    expect(purgeOrderDb).not.toHaveBeenCalled();
  });
  it("does not let a customer retry deletion", async () => {
    vi.mocked(isOperatorAuthorized).mockReturnValue(false);
    expect((await purge(request({ orderId: legacyOrder.id }))).status).toBe(401);
    expect(getOrderDb).not.toHaveBeenCalled();
    expect(purgeOrderDb).not.toHaveBeenCalled();
  });
  it.each([["printing"], { toString: "printing" }, 1, null])("rejects non-string status values: %j", async value => {
    expect((await status(request({ orderId: legacyOrder.id, status: value }, "PATCH"))).status).toBe(400);
    expect(setOrderStatusDb).not.toHaveBeenCalled();
    expect(getOrderDb).not.toHaveBeenCalled();
  });
});
