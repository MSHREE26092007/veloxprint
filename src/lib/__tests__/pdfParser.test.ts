import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { detectPages, fileKind } from "../pdfParser";

describe("document page detection", () => {
  it("counts actual PDF pages", async () => {
    const pdf = await PDFDocument.create(); pdf.addPage(); pdf.addPage();
    const bytes = await pdf.save();
    const file = new File([new Uint8Array(bytes)], "two-pages.pdf", { type: "application/pdf" });
    expect(await detectPages(file)).toBe(2);
  });
  it("rejects unreadable or empty PDFs instead of billing one page", async () => {
    await expect(detectPages(new File(["not a PDF"], "broken.pdf"))).rejects.toThrow("damaged");
    await expect(detectPages(new File([], "empty.pdf"))).rejects.toThrow("empty");
  });
  it("does not guess the page count of office documents", async () => {
    expect(fileKind("report.docx")).toBe("other");
    await expect(detectPages(new File(["office data"], "report.docx"))).rejects.toThrow("Export Word");
  });
  it("rejects forged image extensions", async () => {
    await expect(detectPages(new File(["not a picture"], "image.png"))).rejects.toThrow("valid PNG");
  });
});
