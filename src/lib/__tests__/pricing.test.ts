import { describe, it, expect } from "vitest";
import { computeBill, itemTotal, parsePageRange, ratePerPage } from "../pricing";

describe("parsePageRange", () => {
  it("all → every page", () => { expect(parsePageRange("all", 3)).toEqual([1, 2, 3]); });
  it("ranges + singles, deduped/clamped", () => {
    expect(parsePageRange("1-3, 3, 5-99", 6)).toEqual([1, 2, 3, 5, 6]);
  });
  it("invalid → null", () => { expect(parsePageRange("abc", 5)).toBeNull(); });
});

describe("rates", () => {
  it("B&W single ₹2, duplex cheaper", () => {
    expect(ratePerPage("bw", "single", "A4-75")).toBe(2);
    expect(ratePerPage("bw", "double", "A4-75")).toBe(1.5);
    expect(ratePerPage("color", "double", "A4-75")).toBe(8);
  });
  it("A3 doubles, glossy flat", () => {
    expect(ratePerPage("bw", "single", "A3")).toBe(4);
    expect(ratePerPage("color", "single", "glossy")).toBe(25);
  });
});

describe("itemTotal / computeBill", () => {
  it("10pp B&W ×2 copies = ₹40", () => {
    expect(itemTotal({ colorMode: "bw", sides: "single", paperType: "A4-75", binding: "loose", copies: 2, billablePages: 10 })).toBe(40);
  });
  it("spiral adds flat ₹30 once per file", () => {
    expect(itemTotal({ colorMode: "bw", sides: "single", paperType: "A4-75", binding: "spiral", copies: 3, billablePages: 10 })).toBe(90);
  });
  it("lamination is per sheet × copies", () => {
    expect(itemTotal({ colorMode: "bw", sides: "single", paperType: "A4-75", binding: "lamination", copies: 2, billablePages: 5 })).toBe(220);
  });
  it("delivery adds flat fee; pickup doesn't", () => {
    const items = [{ colorMode: "bw" as const, sides: "single" as const, paperType: "A4-75" as const, binding: "loose" as const, copies: 1, billablePages: 5 }];
    expect(computeBill(items, "pickup", false).total).toBe(10);
    expect(computeBill(items, "delivery", false).total).toBe(35);
  });
});
