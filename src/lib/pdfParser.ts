import { PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy, PDFDocumentLoadingTask } from "pdfjs-dist";

// Keep the multipart request below the hosting platform's request limit.
export const MAX_TOTAL_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_FILE_BYTES = MAX_TOTAL_FILE_BYTES;
export const MAX_FILES = 20;
export const ACCEPTED_EXT = ["pdf", "png", "jpg", "jpeg"];

export function fileKind(name: string): "pdf" | "image" | "other" {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg"].includes(ext)) return "image";
  return "other";
}

/** Fail before checkout when a document cannot be counted reliably. */
export async function detectPages(file: File): Promise<number> {
  if (!file.size) throw new Error(`"${file.name}" is empty.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = fileKind(file.name);
  if (kind === "image") {
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    if (!png && !jpeg) throw new Error(`"${file.name}" is not a valid PNG or JPEG image.`);
    if (typeof createImageBitmap === "function") {
      try { const image = await createImageBitmap(file); image.close(); }
      catch { throw new Error(`"${file.name}" could not be read. Export a fresh PNG or JPEG.`); }
    }
    return 1;
  }
  if (kind !== "pdf") throw new Error("Upload a PDF, PNG or JPEG. Export Word documents as PDF first.");
  try {
    const doc = await PDFDocument.load(bytes);
    const pages = doc.getPageCount();
    if (!pages || pages > 2_000) throw new Error("Unsupported page count");
    return pages;
  } catch {
    throw new Error(`"${file.name}" is damaged, password-protected, or too long. Export an unlocked PDF and try again.`);
  }
}

export function imageThumbnail(file: File): string | null {
  return fileKind(file.name) === "image" ? URL.createObjectURL(file) : null;
}

/** Render page one with the worker copied from the installed pdfjs package. */
export async function pdfThumbnail(file: File, width = 240): Promise<string | null> {
  if (fileKind(file.name) !== "pdf") return null;
  let pdf: PDFDocumentProxy | undefined;
  let task: PDFDocumentLoadingTask | undefined;
  try {
    const pdfjs = await import("pdfjs-dist");
    if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const data = new Uint8Array(await file.arrayBuffer());
    task = pdfjs.getDocument({ data });
    pdf = await task.promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const scaled = page.getViewport({ scale: width / viewport.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(scaled.width); canvas.height = Math.ceil(scaled.height);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: scaled, canvas }).promise;
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return null; // A missing preview never changes the validated page count.
  } finally {
    if (task) await task.destroy();
  }
}
export async function fileThumbnail(file: File): Promise<string | null> {
  return imageThumbnail(file) ?? (await pdfThumbnail(file));
}
