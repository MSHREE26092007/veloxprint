import { PDFDocument } from "pdf-lib";
import type { PDFDocumentProxy } from "pdfjs-dist";

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const ACCEPTED_EXT = ["pdf", "docx", "png", "jpg", "jpeg"];

export function fileKind(name: string): "pdf" | "image" | "doc" | "other" {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "pdf";
  if (["png", "jpg", "jpeg", "webp"].includes(ext)) return "image";
  if (["doc", "docx"].includes(ext)) return "doc";
  return "other";
}

/** Client-side page count for PDFs via pdf-lib (images/docx count as 1). */
export async function detectPages(file: File): Promise<number> {
  if (fileKind(file.name) !== "pdf") return 1;
  try {
    const buf = await file.arrayBuffer();
    const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
    return Math.max(1, doc.getPageCount());
  } catch {
    return 1; // unreadable/encrypted — operator confirms at desk
  }
}

export function imageThumbnail(file: File): string | null {
  if (fileKind(file.name) !== "image") return null;
  return URL.createObjectURL(file);
}

/**
 * Render page 1 of a PDF as a thumbnail data-URL using pdfjs-dist.
 * Runs fully in the browser; worker is loaded from the pdfjs-dist bundle
 * via a blob-free `?url` import so Turbopack/webpack handle it. Returns null
 * for non-PDFs or on any render failure (caller falls back to an icon tile).
 */
export async function pdfThumbnail(file: File, width = 240): Promise<string | null> {
  if (fileKind(file.name) !== "pdf") return null;
  try {
    const pdfjs = await import("pdfjs-dist");
    const { GlobalWorkerOptions } = pdfjs;
    // Worker is copied to /public by the `postinstall` script (see package.json).
    if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf: PDFDocumentProxy = await pdfjs.getDocument({ data }).promise;
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const scale = width / viewport.width;
    const scaled = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(scaled.width);
    canvas.height = Math.ceil(scaled.height);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: scaled, canvas }).promise;
    await pdf.cleanup();
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return null;
  }
}

/** Convenience: best available thumbnail for any file (image URL or PDF render). */
export async function fileThumbnail(file: File): Promise<string | null> {
  return imageThumbnail(file) ?? (await pdfThumbnail(file));
}
