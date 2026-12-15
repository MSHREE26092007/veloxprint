import "server-only";
import { createInflate } from "node:zlib";
import { DOCUMENT_LIMITS, InspectionBudget } from "./document-limits";

const signature = Buffer.from("89504e470d0a1a0a", "hex");
const invalid = () => new Error("Invalid PNG structure");
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

type Scanlines = { rowBytes: number; rows: number }[];

function scanlines(width: number, height: number, bitsPerPixel: number, interlaced: boolean): Scanlines {
  if (!interlaced) return [{ rowBytes: Math.ceil(width * bitsPerPixel / 8) + 1, rows: height }];
  const result: Scanlines = [];
  // Adam7 pass origins and strides. Empty passes have no filter byte or data.
  const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
  for (const [x, y, dx, dy] of passes) {
    const columns = Math.max(0, Math.ceil((width - x) / dx));
    const rows = Math.max(0, Math.ceil((height - y) / dy));
    if (columns && rows) result.push({ rowBytes: Math.ceil(columns * bitsPerPixel / 8) + 1, rows });
  }
  return result;
}

/**
 * Validate PNG structure and its zlib scanline stream without decoding an RGBA
 * image. Inflation is streamed in 16 KiB blocks, checked against the exact IHDR
 * size, and destroyed immediately on excess output. Metadata is never inflated.
 */
export async function validatePng(bytes: Buffer, budget: InspectionBudget): Promise<void> {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(signature)) throw invalid();
  let offset = 8, chunks = 0, width = 0, height = 0, color = -1, bitDepth = 0;
  let layout: Scanlines = [], expectedBytes = 0;
  let paletteEntries = 0, transparency = false, startedData = false, endedData = false, ended = false;
  const parts: Buffer[] = [];

  while (offset < bytes.length) {
    if (++chunks > DOCUMENT_LIMITS.pngChunks) budget.reject();
    if (ended || offset + 12 > bytes.length) throw invalid();
    const length = bytes.readUInt32BE(offset);
    if (length > bytes.length - offset - 12) throw invalid();
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type) || type[2] !== type[2].toUpperCase()) throw invalid();
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    budget.chargeWork(length + 4);
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) throw invalid();
    if (chunks === 1 && type !== "IHDR") throw invalid();
    if (startedData && type !== "IDAT") endedData = true;

    if (type === "IHDR") {
      if (chunks !== 1 || length !== 13) throw invalid();
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; color = data[9];
      const depths: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
      if (!depths[color]?.includes(bitDepth) || data[10] !== 0 || data[11] !== 0 || data[12] > 1) throw invalid();
      const channels: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
      layout = scanlines(width, height, channels[color] * bitDepth, data[12] === 1);
      expectedBytes = layout.reduce((total, pass) => total + pass.rows * pass.rowBytes, 0);
      budget.image(width, height, expectedBytes);
    } else if (type === "PLTE") {
      if (paletteEntries || startedData || color === 0 || color === 4 || !length || length > 768 || length % 3 ||
        (color === 3 && length / 3 > 2 ** bitDepth)) throw invalid();
      paletteEntries = length / 3;
    } else if (type === "tRNS") {
      if (transparency || startedData || (color === 0 ? length !== 2 : color === 2 ? length !== 6 :
        color === 3 ? !paletteEntries || !length || length > paletteEntries : true)) throw invalid();
      transparency = true;
    } else if (type === "IDAT") {
      if (endedData || (color === 3 && !paletteEntries)) throw invalid();
      startedData = true;
      parts.push(data);
    } else if (type === "IEND") {
      if (length || !startedData) throw invalid();
      ended = true;
    } else if (type === "acTL" || type === "fcTL" || type === "fdAT") {
      throw invalid(); // One uploaded image must represent one printable page.
    } else if (type[0] === type[0].toUpperCase()) throw invalid();
    offset += 12 + length;
  }
  if (!ended || !parts.length) throw invalid();

  const compressed = Buffer.concat(parts);
  const inflater = createInflate({ chunkSize: 16 * 1024 });
  let total = 0, pass = 0, row = 0, rowOffset = 0;
  inflater.end(compressed);
  try {
    for await (const chunk of inflater) {
      const output = chunk as Buffer;
      total += output.length;
      if (total > expectedBytes) budget.reject();
      budget.chargeWork(output.length);
      let cursor = 0;
      while (cursor < output.length) {
        if (pass >= layout.length) throw invalid();
        if (rowOffset === 0 && output[cursor] > 4) throw invalid();
        const consumed = Math.min(layout[pass].rowBytes - rowOffset, output.length - cursor);
        cursor += consumed;
        rowOffset += consumed;
        if (rowOffset === layout[pass].rowBytes) {
          rowOffset = 0;
          if (++row === layout[pass].rows) { row = 0; pass++; }
        }
      }
    }
    if (total !== expectedBytes || pass !== layout.length || inflater.bytesWritten !== compressed.length) throw invalid();
  } finally { inflater.destroy(); }
}
