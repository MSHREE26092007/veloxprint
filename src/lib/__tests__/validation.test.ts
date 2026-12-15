import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { validateOrderForm, readOrderForm } from "../server/validation";

async function input(overrides: Record<string, unknown> = {}, file?: File) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 3; i++) pdf.addPage();
  const form = new FormData();
  const item = { id: "client-file", fileName: "wrong-name.pdf", detectedPages: 1, billablePages: 1, itemTotal: 0,
    pageRange: "all", copies: 2, colorMode: "color", sides: "double", paperType: "A4-75", orientation: "auto", binding: "spiral", ...overrides };
  form.append("meta", JSON.stringify({ customerName: "Test Customer", customerPhone: "9876543210", hubId: "hub-1",
    fulfillmentType: "pickup", deliveryAddress: null, items: [item] }));
  form.append("file_client-file", file ?? new File([new Uint8Array(await pdf.save())], "real-document.pdf", { type: "application/pdf" }));
  return form;
}

describe("server document validation", () => {
  it("derives the real page count and filename and discards client prices and identifiers", async () => {
    const order = await validateOrderForm(await input());
    expect(order.items[0]).toMatchObject({ detectedPages: 3, billablePages: 3, itemTotal: 0, fileName: "real-document.pdf", copies: 2 });
    expect(order.items[0].id).not.toBe("client-file");
    expect(order.files[0].itemId).toBe(order.items[0].id);
  });
  it("counts an explicit page range against the uploaded document", async () => {
    expect((await validateOrderForm(await input({ pageRange: "1, 3" }))).items[0].billablePages).toBe(2);
  });
  it.each([-1, 0, 0.5, 101, "2"])("rejects invalid copies %s", async copies => {
    await expect(validateOrderForm(await input({ copies }))).rejects.toThrow("copies");
  });
  it.each(["0", "1-4", "3-1", "1,,2", "banana"])("rejects invalid range %s", async pageRange => {
    await expect(validateOrderForm(await input({ pageRange }))).rejects.toThrow("valid pages");
  });
  it("rejects a corrupt PDF rather than charging for one page", async () => {
    await expect(validateOrderForm(await input({}, new File(["not pdf"], "bad.pdf")))).rejects.toThrow("could not be read");
  });
  it("rejects a renamed image without genuine image content", async () => {
    await expect(validateOrderForm(await input({}, new File(["not png"], "bad.png")))).rejects.toThrow("could not be read");
  });
  it("requires DOCX to be exported as PDF instead of guessing pages", async () => {
    await expect(validateOrderForm(await input({}, new File(["document"], "file.docx")))).rejects.toThrow("Supported files");
  });
  it("rejects missing uploads", async () => {
    const form = await input(); form.delete("file_client-file");
    await expect(validateOrderForm(form)).rejects.toThrow("exactly one");
  });
  it("rejects unlisted uploads", async () => {
    const form = await input(); form.append("file_hidden", new File(["hidden"], "hidden.pdf"));
    await expect(validateOrderForm(form)).rejects.toThrow("unexpected file");
  });
  it("rejects unsupported print options", async () => {
    await expect(validateOrderForm(await input({ colorMode: "free" }))).rejects.toThrow("Colour mode");
  });
  it("parses a real multipart request", async () => {
    const form = await readOrderForm(new Request("http://localhost/api/orders/create", { method: "POST", body: await input() }));
    expect((await validateOrderForm(form)).files).toHaveLength(1);
  });
  it("limits actual request bytes even without content-length", async () => {
    const request = new Request("http://localhost/api/orders/create", { method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" }, body: new Uint8Array(4 * 1024 * 1024 + 128 * 1024 + 1) });
    await expect(readOrderForm(request)).rejects.toMatchObject({ status: 413 });
  });
});
