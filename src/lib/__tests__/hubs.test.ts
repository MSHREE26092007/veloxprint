import { describe, expect, it } from "vitest";
import { acceptsOrders, isSampleHub, preferredHub } from "../hubs";
import type { PrintHub } from "@/types/print";

const open: PrintHub = { id: "a", name: "City Print", address: "123 Main St", is_active: true, avg_wait_mins: 5, store_status: "open" };
const busy: PrintHub = { ...open, id: "b", store_status: "busy" };
const closed: PrintHub = { ...open, id: "c", store_status: "closed" };
const inactive: PrintHub = { ...open, id: "d", is_active: false };

describe("shop availability", () => {
  it("keeps busy shops available but never picks inactive or closed shops", () => {
    expect([open, busy, closed, inactive].filter(acceptsOrders)).toEqual([open, busy]);
    expect(preferredHub([closed, inactive], "c")).toBeUndefined();
    expect(preferredHub([closed, inactive, busy], "c")).toBe(busy);
  });
  it("honors a valid choice, otherwise preferring open over busy", () => {
    expect(preferredHub([busy, open], null)).toBe(open);
    expect(preferredHub([busy, open], "b")).toBe(busy);
  });
  it("recognizes all three seeded shops", () => {
    for (const name of ["Campus Gate Hub", "Central Library Kiosk", "Market Square Express"]) {
      expect(isSampleHub({ name })).toBe(true);
    }
    expect(isSampleHub(open)).toBe(false);
  });
});
