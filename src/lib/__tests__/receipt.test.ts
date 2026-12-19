import { describe, expect, it } from "vitest";
import { paymentReceipt } from "../receipt";

const item = {
  fileName: "secret-file.pdf", storagePath: "private-path", billablePages: 2,
  copies: 3, colorMode: "color", sides: "double", paperType: "A4-100", binding: "spiral", itemTotal: 131.19,
} as const;
const order = {
  orderNumber: "VP-13572468", fulfillmentType: "delivery", paymentStatus: "paid",
  createdAt: "2026-04-15T10:00:00Z", items: [item], totalAmount: 181.23,
  customerName: "Private Name", pickupPin: "4937", deliveryAddress: "Private Street", customerPhone: "9999912345",
  paymentRef: "private-bank-reference", accessToken: "private-pass",
} as const;

describe("payment receipt", () => {
  it("requires confirmed payment", async () => {
    await expect(paymentReceipt({ ...order, items: [item], paymentStatus: "pending" })).rejects.toThrow("Payment");
  });

  it("uses original line amounts, includes combined charges and omits private information", async () => {
    const blob = await paymentReceipt({ ...order, items: [item] });
    expect(blob.type).toBe("application/pdf");
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useSystemFonts: true });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const content = await (await pdf.getPage(1)).getTextContent();
      const text = content.items.map(x => "str" in x ? x.str : "").join(" ");
      for (const value of [order.orderNumber, "Delivery and applicable GST", "131.19", "50.04", "INR 181.23"]) {
        expect(text).toContain(value);
      }
      for (const value of [order.customerName, order.pickupPin, order.customerPhone, order.deliveryAddress,
        order.accessToken, order.paymentRef, item.fileName, item.storagePath]) {
        expect(text).not.toContain(value);
      }
    } finally { await task.destroy(); }
  });
});
