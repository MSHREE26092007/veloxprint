import { describe, expect, it } from "vitest";
import { normalizeOrderNumber, normalizePhone, orderShareText, whatsappNumber, whatsappUrl } from "../customer";

describe("normalizePhone", () => {
  it("strips formatting and country code", () => {
    expect(normalizePhone("+91 98765-43210")).toBe("9876543210");
    expect(normalizePhone("09876543210")).toBe("9876543210");
    expect(normalizePhone("98765 43210")).toBe("9876543210");
  });
});

describe("whatsappNumber / whatsappUrl", () => {
  it("prefixes 91 for 10-digit numbers", () => {
    expect(whatsappNumber("9876543210")).toBe("919876543210");
    expect(whatsappNumber("+1 555 010 2030")).toBe("15550102030");
  });

  it("builds a wa.me deep link with encoded text", () => {
    expect(whatsappUrl("9876543210", "hi there")).toBe("https://wa.me/919876543210?text=hi%20there");
  });

  it("falls back to the share picker when no number", () => {
    expect(whatsappUrl("", "hi")).toBe("https://wa.me/?text=hi");
    expect(whatsappNumber("123")).toBe("");
  });
});

describe("orderShareText", () => {
  it("keeps the delivery address and location out of the WhatsApp message", () => {
    const text = orderShareText({ orderNumber: "VP-1234", totalAmount: 56, deliveryAddress: "Private address GPS 13.000, 80.000", fulfillmentType: "delivery" });
    expect(text).toContain("delivery");
    expect(text).not.toMatch(/Private address|GPS|13.000|80.000/);
  });
  it("shares order details without exposing the handover PIN", () => {
    const t = orderShareText({ orderNumber: "VP-1234", pickupPin: "4829", totalAmount: 56, hubName: "Campus Gate Hub", fulfillmentType: "pickup" });
    expect(t).toContain("VP-1234");
    expect(t).not.toContain("4829");
    expect(t).toContain("₹56");
    expect(t).toContain("Campus Gate Hub");
  });
});

describe("normalizeOrderNumber", () => {
  it("accepts forgiving input", () => {
    expect(normalizeOrderNumber("vp-1234")).toBe("VP-1234");
    expect(normalizeOrderNumber("#VP-1234")).toBe("VP-1234");
    expect(normalizeOrderNumber(" 1234 ")).toBe("VP-1234");
    expect(normalizeOrderNumber(" 12345678 ")).toBe("VP-12345678");
    expect(normalizeOrderNumber("# 12345678")).toBe("VP-12345678");
    expect(normalizeOrderNumber("1234567")).toBe("1234567");
  });
});

