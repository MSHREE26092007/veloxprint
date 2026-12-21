import "server-only";
import { PDFDocument } from "pdf-lib";
import { randomUUID } from "node:crypto";
import { parsePageRange } from "@/lib/pricing";
import { normalizePhone } from "@/lib/customer";
import { MAX_FILE_BYTES, MAX_TOTAL_FILE_BYTES, MAX_FILES } from "@/lib/pdfParser";
import type { CreateInput } from "./repository";
import type { OrderItem } from "@/types/print";
import { ApiError } from "./http";
import { InspectionBudget } from "./document-limits";
import { countPdfPages } from "./pdf-inspection";
import { validatePng } from "./png-inspection";

const MAX_REQUEST_BYTES = MAX_TOTAL_FILE_BYTES + 128 * 1024;
const MAX_PAGES = 2000;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError("Invalid order metadata.");
  return value as Record<string, unknown>;
}
function text(value: unknown, field: string, max: number, min = 1): string {
  if (typeof value !== "string") throw new ApiError(field + " is required.");
  const s = value.trim();
  if (s.length < min || s.length > max || /[\u0000-\u001f]/.test(s))
    throw new ApiError(field + " is invalid.");
  return s;
}
function choice<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) throw new ApiError(field + " is invalid.");
  return value as T;
}

/** Bound the actual body, including chunked requests, before parsing multipart. */
export async function readOrderForm(req: Request): Promise<FormData> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;"))
    throw new ApiError("Upload documents using multipart form data.", 415);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES)
    throw new ApiError("The combined files must be 4 MB or smaller.", 413);
  if (!req.body) throw new ApiError("Upload at least one document.");
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > MAX_REQUEST_BYTES) {
        await reader.cancel();
        throw new ApiError("The combined files must be 4 MB or smaller.", 413);
      }
      parts.push(result.value);
    }
  } finally { reader.releaseLock(); }
  try {
    return await new Request(req.url, {
      method: "POST", headers: { "content-type": contentType }, body: Buffer.concat(parts),
    }).formData();
  } catch { throw new ApiError("The upload is incomplete or malformed. Please select the files again."); }
}

async function countPages(file: File, bytes: Buffer, budget: InspectionBudget): Promise<number> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  try {
    if (ext === "pdf") {
      if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-"))) throw new Error("Invalid PDF");
      return await countPdfPages(bytes, budget, MAX_PAGES);
    }
    if (ext === "png") {
      await validatePng(bytes, budget);
      return 1;
    }
    if (ext === "jpg" || ext === "jpeg") {
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Error("Invalid JPEG");
      // pdf-lib's JPEG embedder reads markers and dimensions, not raster data.
      const pdf = await PDFDocument.create();
      const image = await pdf.embedJpg(bytes);
      budget.image(image.width, image.height);
      return 1;
    }
    throw new ApiError("Supported files are PDF, PNG and JPEG. Export other documents as PDF first.");
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError("A document could not be read. Upload a valid, unencrypted PDF, PNG or JPEG.");
  }
}

/** Never trust client page counts, totals, filenames or print option values. */
export async function validateOrderForm(form: FormData, testHubId?: string): Promise<Omit<CreateInput, "accessTokenHash" | "operatorTest"> & { retryKey?: string }> {
  const raw = form.get("meta");
  if (typeof raw !== "string" || raw.length > 50_000 || form.getAll("meta").length !== 1)
    throw new ApiError("Order metadata is missing or too large.");
  let meta: Record<string, unknown>;
  try { meta = record(JSON.parse(raw)); }
  catch { throw new ApiError("Order metadata must be valid JSON."); }

  const retryKey = meta.retryKey === undefined ? undefined : text(meta.retryKey, "Checkout key", 64, 64);
  const expectedTotalPaise = meta.expectedTotalPaise;
  if (expectedTotalPaise !== undefined && (typeof expectedTotalPaise !== "number"
    || !Number.isSafeInteger(expectedTotalPaise) || expectedTotalPaise < 0))
    throw new ApiError("Review the order total and try again.");
  const customerName = testHubId ? "ADMIN TEST - DO NOT PRINT" : text(meta.customerName, "Customer name", 100);
  const customerPhone = testHubId ? "N/A" : normalizePhone(text(meta.customerPhone, "Phone number", 24));
  if (!testHubId && (!/^\d{10}$/.test(customerPhone) || /^(\d)\1{9}$/.test(customerPhone)))
    throw new ApiError("Enter a valid 10-digit phone number.");
  const fulfillmentType = testHubId ? "pickup" : choice(meta.fulfillmentType, ["pickup", "delivery"] as const, "Collection method");
  const hubId = testHubId ?? text(meta.hubId, "Printing shop", 100);
  const deliveryAddress = fulfillmentType === "delivery" ? text(meta.deliveryAddress, "Delivery address", 500, 10) : null;
  if (!Array.isArray(meta.items) || !meta.items.length || meta.items.length > MAX_FILES)
    throw new ApiError("Choose between 1 and 20 documents.");

  const expected = new Set<string>();
  const items: Omit<OrderItem, "orderId" | "storagePath" | "isFilePurged">[] = [];
  const files: CreateInput["files"] = [];
  let totalBytes = 0;
  const budget = new InspectionBudget();

  for (const input of meta.items) {
    const item = record(input);
    const clientId = text(item.id, "Document identifier", 64);
    if (!/^[A-Za-z0-9_-]+$/.test(clientId) || expected.has(clientId)) throw new ApiError("Document identifiers must be unique.");
    expected.add(clientId);
    const uploads = form.getAll("file_" + clientId);
    if (uploads.length !== 1 || !(uploads[0] instanceof File)) throw new ApiError("Every document must have exactly one uploaded file.");
    const file = uploads[0];
    if (!file.size) throw new ApiError("Empty files cannot be printed.");
    totalBytes += file.size;
    if (file.size > MAX_FILE_BYTES || totalBytes > MAX_TOTAL_FILE_BYTES)
      throw new ApiError("The combined files must be 4 MB or smaller.", 413);
    const fileName = text(file.name, "Filename", 180);
    if (/[\\/\u007f]/.test(fileName) || fileName === "." || fileName === "..") throw new ApiError("Invalid filename.");
    const copies = item.copies;
    if (typeof copies !== "number" || !Number.isInteger(copies) || copies < 1 || copies > 100)
      throw new ApiError("Choose between 1 and 100 copies per document.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const detectedPages = await countPages(file, bytes, budget);
    const pageRange = typeof item.pageRange === "string" ? item.pageRange.trim() || "all" : "all";
    if (pageRange.length > 1000) throw new ApiError("Page selection is too long.");
    const selected = parsePageRange(pageRange, detectedPages);
    if (!selected?.length) throw new ApiError("Select valid pages within each document's page count.");
    const id = randomUUID();
    items.push({
      id, fileName, detectedPages, pageRange, billablePages: selected.length, copies, itemTotal: 0,
      colorMode: choice(item.colorMode, ["bw", "color"] as const, "Colour mode"),
      sides: choice(item.sides, ["single", "double"] as const, "Sides"),
      paperType: choice(item.paperType, ["A4-75", "A4-100", "A3", "glossy"] as const, "Paper"),
      orientation: choice(item.orientation, ["portrait", "landscape", "auto"] as const, "Orientation"),
      binding: choice(item.binding, ["loose", "staple", "spiral", "soft", "lamination"] as const, "Binding"),
    });
    files.push({ itemId: id, name: fileName, bytes });
  }
  for (const key of form.keys()) {
    if (key !== "meta" && (!key.startsWith("file_") || !expected.has(key.slice(5))))
      throw new ApiError("The upload contains an unexpected file.");
  }
  return { customerName, customerPhone, hubId, fulfillmentType, deliveryAddress, items, files, expectedTotalPaise, retryKey };
}
