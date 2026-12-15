import "server-only";
import { ApiError } from "./http";

// These are limits on work done during inspection, independent of the 4 MiB
// upload limit. One budget is shared by every document in an order.
export const DOCUMENT_LIMITS = Object.freeze({
  decodedBytes: 32 * 1024 * 1024,
  pdfStreamBytes: 2 * 1024 * 1024,
  parserWork: 64 * 1024 * 1024,
  objects: 100_000,
  depth: 64,
  tokenBytes: 64 * 1024,
  imagePixels: 8_000_000,
  pngChunks: 2048,
});

export class InspectionBudget {
  private decoded = 0;
  private work = 0;
  private objects = 0;
  // pdf-lib can wrap parser errors while trying to recover a malformed object.
  // Retain a resource rejection so that recovery cannot obscure or bypass it.
  failure: ApiError | undefined;

  reject(): never {
    this.failure ??= new ApiError("The documents are too complex to process safely. Simplify or split the files and try again.", 413);
    throw this.failure;
  }

  chargeWork(amount = 1): void {
    if (this.failure) throw this.failure;
    this.work += amount;
    if (!Number.isSafeInteger(amount) || amount < 0 || this.work > DOCUMENT_LIMITS.parserWork) this.reject();
  }

  chargeObjects(amount = 1): void {
    if (this.failure) throw this.failure;
    this.objects += amount;
    if (!Number.isSafeInteger(amount) || amount < 0 || this.objects > DOCUMENT_LIMITS.objects) this.reject();
  }

  reserveDecoded(amount: number): void {
    if (this.failure) throw this.failure;
    if (!Number.isSafeInteger(amount) || amount < 0 || amount > DOCUMENT_LIMITS.decodedBytes - this.decoded) this.reject();
    this.decoded += amount;
  }

  decoderCapacity(): number {
    if (this.failure || this.decoded >= DOCUMENT_LIMITS.decodedBytes) this.reject();
    return Math.min(DOCUMENT_LIMITS.pdfStreamBytes, DOCUMENT_LIMITS.decodedBytes - this.decoded);
  }

  image(width: number, height: number, scanlineBytes = 0): void {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
      throw new Error("Invalid image dimensions");
    const pixels = width * height;
    if (!Number.isSafeInteger(pixels) || pixels > DOCUMENT_LIMITS.imagePixels)
      throw new ApiError("Images must be 8 megapixels or smaller.", 413);
    // No RGBA raster is allocated during validation. Account for its size too,
    // so a collection of highly compressed images cannot evade the order limit.
    this.reserveDecoded(Math.max(pixels * 4, scanlineBytes));
  }
}
