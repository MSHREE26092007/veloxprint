import { describe, expect, it } from "vitest";
import { acceptsOrders, isSampleHub, preferredHub, shopReadinessProblems } from "../hubs";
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

it("distinguishes missing, sample, inactive and closed shops from a published shop", () => {
  const demo = { ...open, name: "Campus Gate Hub" };
  expect(shopReadinessProblems([], true)[0]).toMatch(/No shop/);
  expect(shopReadinessProblems([demo], true)[0]).toMatch(/Only sample/);
  expect(shopReadinessProblems([inactive], true)[0]).toMatch(/inactive/);
  expect(shopReadinessProblems([inactive, closed], true)[0]).toMatch(/closed/);
  expect(shopReadinessProblems([open, { ...demo, is_active: false }], true)).toEqual([]);
  expect(shopReadinessProblems([busy], true)).toEqual([]);
});

it("distinguishes an inactive open shop from private and closed shops without sharing details", () => {
  const hidden = { ...inactive, store_status: "closed" as const };
  expect(shopReadinessProblems([inactive], true)[0]).toMatch(/hidden/);
  expect(shopReadinessProblems([hidden], true)[0]).toMatch(/inactive and closed/);
  const report = shopReadinessProblems([{ ...hidden, name: "Private test counter" }], true);
  expect(report[0]).toMatch(/test or private/);
  expect(report.join(" ")).not.toContain(hidden.address);
});
