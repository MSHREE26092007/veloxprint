import { describe, it, expect } from "vitest";
import { computeBill, itemTotal, parsePageRange, ratePerPage, DEFAULT_RATES, inrShort, upiIntent } from "../pricing";

describe("parsePageRange", () => {
  it("all → every page", () => { expect(parsePageRange("all", 3)).toEqual([1, 2, 3]); });
  it("ranges + singles are deduplicated", () => {
    expect(parsePageRange("1-3, 3, 5-6", 6)).toEqual([1, 2, 3, 5, 6]);
  });
  it("rejects out-of-range, incomplete, reversed and unsafe ranges", () => {
    for (const range of ["0", "1-99", "5-2", "1,", "9999999999999999999999999999"]) expect(parsePageRange(range, 6)).toBeNull();
    expect(parsePageRange("all", Infinity)).toBeNull();
    expect(parsePageRange("all", -1)).toBeNull();
    expect(parsePageRange("all", 1.5)).toBeNull();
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

describe("direct UPI payment links", () => {
  it("includes the exact order amount, recipient and order note", () => {
    const link = new URL(upiIntent(78.25, "VeloxPrint VP-1234", "shreem4495@nyes", "SHREE M"));
    expect(link.protocol).toBe("upi:");
    expect(link.hostname).toBe("pay");
    expect(Object.fromEntries(link.searchParams)).toEqual({
      pa: "shreem4495@nyes", pn: "SHREE M", cu: "INR", tn: "VeloxPrint VP-1234", am: "78.25",
    });
  });

  it("leaves the amount to the payer when there is no order bill", () => {
    const link = new URL(upiIntent(null, "VeloxPrint payment", "shreem4495@nyes", "SHREE M"));
    expect(link.searchParams.has("am")).toBe(false);
    expect(link.searchParams.get("pa")).toBe("shreem4495@nyes");
    expect(link.searchParams.get("cu")).toBe("INR");
  });

  it("escapes recipient names and notes without adding payment parameters", () => {
    const link = new URL(upiIntent(1.5, "VP-1234 & am=999", "qa@upi", "Print & Copy"));
    expect(link.searchParams.get("pn")).toBe("Print & Copy");
    expect(link.searchParams.get("tn")).toBe("VP-1234 & am=999");
    expect(link.searchParams.getAll("am")).toEqual(["1.50"]);
  });

  it.each([0, -1, NaN, Infinity, 10.001, Number.MAX_SAFE_INTEGER])(
    "does not launch an unpriced or invalid order amount: %s", amount => {
      expect(upiIntent(amount, "VeloxPrint VP-1234", "qa@upi", "QA Counter")).toBe("");
    },
  );

  it("does not create a transfer link without a recipient", () => {
    expect(upiIntent(null, "VeloxPrint payment")).toBe("");
  });
});

describe("itemTotal / computeBill", () => {
  it("10pp B&W ×2 copies = ₹40", () => {
    expect(itemTotal({ colorMode: "bw", sides: "single", paperType: "A4-75", binding: "loose", copies: 2, billablePages: 10 })).toBe(40);
  });
  it("spiral adds ₹30 for each bound copy", () => {
    expect(itemTotal({ colorMode: "bw", sides: "single", paperType: "A4-75", binding: "spiral", copies: 3, billablePages: 10 })).toBe(150);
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


describe("per-document currency rounding", () => {
  const spec = { colorMode: "bw" as const, sides: "single" as const, paperType: "A3" as const, binding: "loose" as const, copies: 1, billablePages: 1 };
  const fractionalRates = { ...DEFAULT_RATES, bwSingle: 1.01, a3Multiplier: 1.5, gstPercent: 18 };

  it("rounds each stored item before computing the subtotal", () => {
    expect(itemTotal(spec, fractionalRates)).toBe(1.52);
    const bill = computeBill([spec, spec], "pickup", false, fractionalRates);
    expect(bill.subtotal).toBe(3.04);
    expect(bill.total).toBe(3.04);
    expect(bill.subtotal).toBe(itemTotal(spec, fractionalRates) * 2);
  });

  it("rounds configured GST on the rounded subtotal and adds delivery in paise", () => {
    const bill = computeBill([spec, spec], "delivery", true, fractionalRates);
    expect(bill).toEqual({ subtotal: 3.04, bindingTotal: 0, deliveryFee: 25, gst: 0.55, total: 28.59 });
    expect(computeBill([spec, spec], "pickup", true, { ...fractionalRates, gstPercent: 2.5 }).gst).toBe(0.08);
  });

  it("keeps the finishing and print breakdown consistent with stored line totals", () => {
    const rates = { ...fractionalRates, bindingSpiral: 0.01 };
    const bound = { ...spec, binding: "spiral" as const };
    const bill = computeBill([bound, bound], "pickup", false, rates);
    expect(itemTotal(bound, rates)).toBe(1.53);
    expect(bill.subtotal).toBe(3.06);
    expect(bill.bindingTotal).toBe(0.02);
    expect(Math.round((bill.subtotal - bill.bindingTotal) * 100)).toBe(304);
  });

  it("retains paise in compact checkout labels", () => {
    expect(inrShort(1.5)).toBe("₹1.5");
    expect(inrShort(3.04)).toBe("₹3.04");
  });
});
