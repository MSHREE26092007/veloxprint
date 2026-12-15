import "server-only";
import { inflateSync } from "node:zlib";
import {
  PDFArray, PDFContext, PDFDict, PDFName, PDFNull, PDFNumber, PDFObject,
  PDFObjectParser, PDFParser, PDFRawStream, PDFRef,
} from "pdf-lib";
import ByteStream from "pdf-lib/cjs/core/parser/ByteStream";
import { ApiError } from "./http";
import { DOCUMENT_LIMITS, InspectionBudget } from "./document-limits";

const name = PDFName.of;
const MAX_XREF_ENTRIES = 50_000;
const MAX_OBJECT_NUMBER = 0x7fffffff;
const unsupported = () => new ApiError("This PDF uses unsupported structural compression. Re-export it as a standard PDF and try again.");
const invalid = () => new Error("Invalid PDF structure");

/**
 * Per-instance guards for pdf-lib 1.17.1's tokenizer. The byte reader is guarded
 * as well as parseObject: trailer/xref scans, long names/strings, backtracking,
 * and malformed stream lengths must not escape the object/depth budget.
 * Do not replace this with a raw-file regex preflight or PDFDocument.load().
 */
class PdfReadGuard {
  private depth = 0;
  private tokenEnd = Infinity;

  constructor(private reader: ByteStream, private budget: InspectionBudget, length: number) {
    const next = reader.next.bind(reader);
    reader.next = () => {
      budget.chargeWork();
      if (reader.offset() >= this.tokenEnd) budget.reject();
      if (reader.offset() >= length) throw invalid();
      return next();
    };
    const moveTo = reader.moveTo.bind(reader);
    reader.moveTo = offset => {
      budget.chargeWork();
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > length) throw invalid();
      moveTo(offset);
    };
    const slice = reader.slice.bind(reader);
    reader.slice = (start, end) => {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > length) throw invalid();
      budget.chargeWork(end - start);
      return slice(start, end);
    };
  }

  object<T>(parse: () => T): T {
    this.budget.chargeObjects();
    if (++this.depth > DOCUMENT_LIMITS.depth) this.budget.reject();
    try { return parse(); }
    catch (error) {
      if (error instanceof ApiError) this.budget.failure ??= error;
      throw error;
    } finally { this.depth--; }
  }

  token<T>(limit: number, parse: () => T): T {
    this.budget.chargeObjects();
    const previous = this.tokenEnd;
    this.tokenEnd = Math.min(previous, this.reader.offset() + limit);
    try { return parse(); }
    finally { this.tokenEnd = previous; }
  }

  number(parse: () => number): number {
    const value = this.token(64, parse);
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) throw invalid();
    return value;
  }

  requireTopLevelStream(): void {
    if (this.depth !== 1) throw invalid();
  }
}

class BoundedObjectParser extends PDFObjectParser {
  private guard: PdfReadGuard;

  constructor(bytes: Uint8Array, context: PDFContext, budget: InspectionBudget) {
    super(ByteStream.of(bytes), context);
    this.guard = new PdfReadGuard(this.bytes, budget, bytes.length);
  }

  override parseObject(): PDFObject {
    return this.guard.object(() => {
      const object = super.parseObject();
      // A compressed object stream cannot itself contain stream objects.
      if (object instanceof PDFRawStream) throw invalid();
      return object;
    });
  }
  protected override parseName() { return this.guard.token(256, () => super.parseName()); }
  protected override parseString() { return this.guard.token(DOCUMENT_LIMITS.tokenBytes, () => super.parseString()); }
  protected override parseHexString() { return this.guard.token(DOCUMENT_LIMITS.tokenBytes, () => super.parseHexString()); }
  protected override parseRawInt() { return this.guard.number(() => super.parseRawInt()); }
  protected override parseRawNumber() { return this.guard.number(() => super.parseRawNumber()); }

  integer(): number { this.skipWhitespaceAndComments(); return this.parseRawInt(); }
  position(): number { return this.bytes.offset(); }
  whitespace(): void { this.skipWhitespaceAndComments(); }
}

function integer(object: PDFObject | undefined, min: number, max: number): number {
  if (!(object instanceof PDFNumber)) throw invalid();
  const value = object.asNumber();
  if (!Number.isSafeInteger(value) || value < min || value > max) throw invalid();
  return value;
}

function whitespace(byte: number): boolean { return byte === 0 || byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32; }

function asciiHex(bytes: Uint8Array, limit: number, budget: InspectionBudget): Buffer {
  const output = Buffer.alloc(Math.min(limit, Math.ceil(bytes.length / 2)));
  let length = 0, high = -1, ended = false;
  const put = (value: number) => { if (length >= limit) budget.reject(); output[length++] = value; };
  for (const byte of bytes) {
    if (whitespace(byte)) continue;
    if (ended) throw invalid();
    if (byte === 62) { if (high >= 0) put(high * 16); ended = true; continue; }
    const nibble = byte >= 48 && byte <= 57 ? byte - 48 : byte >= 65 && byte <= 70 ? byte - 55 : byte >= 97 && byte <= 102 ? byte - 87 : -1;
    if (nibble < 0) throw invalid();
    if (high < 0) high = nibble;
    else { put(high * 16 + nibble); high = -1; }
  }
  if (!ended) throw invalid();
  return output.subarray(0, length);
}

function ascii85(bytes: Uint8Array, limit: number, budget: InspectionBudget): Buffer {
  const output = Buffer.alloc(Math.min(limit, bytes.length * 4));
  let length = 0, value = 0, digits = 0, ended = false;
  const put = (number: number, count: number) => {
    if (number > 0xffffffff) throw invalid();
    if (length + count > limit) budget.reject();
    for (let i = 0; i < count; i++) output[length++] = Math.floor(number / 2 ** (24 - i * 8)) & 255;
  };
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if (whitespace(byte)) continue;
    if (ended) throw invalid();
    if (byte === 126 && bytes[++i] === 62) {
      if (digits === 1) throw invalid();
      if (digits > 1) {
        const count = digits - 1;
        while (digits++ < 5) value = value * 85 + 84;
        put(value, count);
      }
      ended = true;
    } else if (byte === 122 && digits === 0) put(0, 4);
    else {
      if (byte < 33 || byte > 117) throw invalid();
      value = value * 85 + byte - 33;
      if (++digits === 5) { put(value, 4); value = 0; digits = 0; }
    }
  }
  if (!ended) throw invalid();
  return output.subarray(0, length);
}

function runLength(bytes: Uint8Array, limit: number, budget: InspectionBudget): Buffer {
  // Validate the entire encoding and compute its exact size before allocating.
  // Reserving the maximum capacity for every tiny stream would bypass the
  // aggregate decoded-byte accounting through otherwise unused backing buffers.
  let length = 0, ended = false;
  for (let i = 0; i < bytes.length;) {
    const control = bytes[i++];
    if (control === 128) {
      if (i !== bytes.length) throw invalid();
      ended = true;
      break;
    }
    const count = control < 128 ? control + 1 : 257 - control;
    if (length + count > limit) budget.reject();
    const encodedLength = control < 128 ? count : 1;
    if (i + encodedLength > bytes.length) throw invalid();
    i += encodedLength;
    length += count;
  }
  if (!ended) throw invalid();
  // decodeStructure charged the first input pass; charge the second input pass
  // and decoded writes before performing either of them.
  budget.chargeWork(bytes.length + length);
  const output = Buffer.alloc(length);
  for (let i = 0, written = 0; bytes[i] !== 128;) {
    const control = bytes[i++];
    const count = control < 128 ? control + 1 : 257 - control;
    if (control < 128) {
      output.set(bytes.subarray(i, i + count), written);
      i += count;
    } else output.fill(bytes[i++], written, written + count);
    written += count;
  }
  return output;
}

function unfilterPredictor(bytes: Buffer, params: PDFObject | undefined, budget: InspectionBudget): Buffer {
  if (!params || params === PDFNull) return bytes;
  if (!(params instanceof PDFDict)) throw invalid();
  const predictor = params.lookup(name("Predictor"));
  if (!predictor || integer(predictor, 1, 15) === 1) return bytes;
  const value = integer(predictor, 1, 15);
  const colors = params.lookup(name("Colors"));
  const bits = params.lookup(name("BitsPerComponent"));
  if ((colors && integer(colors, 1, 32) !== 1) || (bits && integer(bits, 1, 16) !== 8)) throw unsupported();
  const columns = integer(params.lookup(name("Columns")) ?? PDFNumber.of(1), 1, DOCUMENT_LIMITS.pdfStreamBytes);
  const rowSize = columns + (value >= 10 ? 1 : 0);
  if ((value !== 2 && value < 10) || bytes.length % rowSize !== 0) throw unsupported();
  const length = bytes.length / rowSize * columns;
  if (length > budget.decoderCapacity()) budget.reject();
  budget.reserveDecoded(length);
  budget.chargeWork(bytes.length);
  const output = Buffer.alloc(length);
  for (let source = 0, target = 0; source < bytes.length;) {
    const filter = value === 2 ? 1 : bytes[source++];
    if (filter > 4) throw invalid();
    for (let col = 0; col < columns; col++, source++, target++) {
      const left = col ? output[target - 1] : 0;
      const above = target >= columns ? output[target - columns] : 0;
      const upperLeft = col && target >= columns ? output[target - columns - 1] : 0;
      let correction = 0;
      if (filter === 1) correction = left;
      if (filter === 2) correction = above;
      if (filter === 3) correction = Math.floor((left + above) / 2);
      if (filter === 4) {
        const prediction = left + above - upperLeft;
        const a = Math.abs(prediction - left), b = Math.abs(prediction - above), c = Math.abs(prediction - upperLeft);
        correction = a <= b && a <= c ? left : b <= c ? above : upperLeft;
      }
      output[target] = (bytes[source] + correction) & 255;
    }
  }
  return output;
}

/** Only streams needed to read PDF structure are decoded; page/image streams remain opaque. */
function decodeStructure(stream: PDFRawStream, budget: InspectionBudget): Uint8Array {
  const filter = stream.dict.lookup(name("Filter"));
  const params = stream.dict.lookup(name("DecodeParms"));
  const filters = filter instanceof PDFArray ? filter.asArray() : filter ? [filter] : [];
  if (filters.length > 4) budget.reject();
  let output: Buffer = Buffer.from(stream.contents);
  if (!filters.length) {
    if (output.length > budget.decoderCapacity()) budget.reject();
    budget.reserveDecoded(output.length);
    return output;
  }
  for (let i = 0; i < filters.length; i++) {
    const encoding = stream.dict.context.lookup(filters[i]);
    if (!(encoding instanceof PDFName)) throw invalid();
    const options = params instanceof PDFArray ? params.lookup(i) : i === 0 ? params : undefined;
    const limit = budget.decoderCapacity();
    budget.chargeWork(output.length);
    const type = encoding.decodeText();
    if (type === "FlateDecode" || type === "Fl") {
      try { output = inflateSync(output, { maxOutputLength: limit }); }
      catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE") budget.reject();
        throw error;
      }
    } else if (type === "ASCIIHexDecode" || type === "AHx") output = asciiHex(output, limit, budget);
    else if (type === "ASCII85Decode" || type === "A85") output = ascii85(output, limit, budget);
    else if (type === "RunLengthDecode" || type === "RL") output = runLength(output, limit, budget);
    else throw unsupported();
    budget.reserveDecoded(output.length);
    output = unfilterPredictor(output, options, budget);
  }
  return output;
}

function readObjectStream(stream: PDFRawStream, bytes: Uint8Array, budget: InspectionBudget): void {
  const count = integer(stream.dict.lookup(name("N")), 1, MAX_XREF_ENTRIES);
  const first = integer(stream.dict.lookup(name("First")), 1, bytes.length);
  budget.chargeObjects(count);
  const header = new BoundedObjectParser(bytes.subarray(0, first), stream.dict.context, budget);
  const headers: { number: number; offset: number }[] = [];
  const seen = new Set<number>();
  for (let i = 0; i < count; i++) {
    const number = header.integer(), offset = header.integer();
    if (!Number.isSafeInteger(number) || number < 1 || number > MAX_OBJECT_NUMBER || seen.has(number) ||
      !Number.isSafeInteger(offset) || offset < 0 || first + offset >= bytes.length ||
      (i > 0 && offset <= headers[i - 1].offset)) throw invalid();
    seen.add(number);
    headers.push({ number, offset });
  }
  header.whitespace();
  if (header.position() !== first) throw invalid();
  for (let i = 0; i < headers.length; i++) {
    const end = i + 1 < headers.length ? first + headers[i + 1].offset : bytes.length;
    const parser = new BoundedObjectParser(bytes.subarray(first + headers[i].offset, end), stream.dict.context, budget);
    const object = parser.parseObject();
    parser.whitespace();
    if (parser.position() !== end - first - headers[i].offset) throw invalid();
    stream.dict.context.assign(PDFRef.of(headers[i].number, 0), object);
  }
}

function readXrefStream(stream: PDFRawStream, bytes: Uint8Array, budget: InspectionBudget): void {
  const dict = stream.dict;
  const size = integer(dict.lookup(name("Size")), 1, MAX_OBJECT_NUMBER);
  const widths = dict.lookup(name("W"));
  if (!(widths instanceof PDFArray) || widths.size() !== 3) throw invalid();
  let entrySize = 0;
  for (let i = 0; i < 3; i++) entrySize += integer(widths.lookup(i), 0, 4);
  if (!entrySize) throw invalid();
  const index = dict.lookup(name("Index"));
  let entries = 0;
  if (index) {
    if (!(index instanceof PDFArray) || index.size() % 2 || index.size() > MAX_XREF_ENTRIES * 2) throw invalid();
    let previousEnd = 0;
    for (let i = 0; i < index.size(); i += 2) {
      const first = integer(index.lookup(i), 0, size - 1);
      const count = integer(index.lookup(i + 1), 1, MAX_XREF_ENTRIES);
      if (first < previousEnd || first + count > size) throw invalid();
      entries += count;
      if (entries > MAX_XREF_ENTRIES) budget.reject();
      previousEnd = first + count;
    }
  } else entries = size;
  if (entries > MAX_XREF_ENTRIES) budget.reject();
  budget.chargeObjects(entries);
  if (entrySize * entries !== bytes.length) throw invalid();
  // The outer parser scans indirect objects itself; it needs trailer references,
  // not an allocated array of every xref entry (which it discards anyway).
  const trailer = dict.context.trailerInfo;
  trailer.Root = dict.get(name("Root")) ?? trailer.Root;
  trailer.Encrypt = dict.get(name("Encrypt")) ?? trailer.Encrypt;
  trailer.Info = dict.get(name("Info")) ?? trailer.Info;
  trailer.ID = dict.get(name("ID")) ?? trailer.ID;
}

class BoundedPdfParser extends PDFParser {
  private guard: PdfReadGuard;

  constructor(bytes: Uint8Array, private budget: InspectionBudget) {
    super(bytes, 100, true);
    this.guard = new PdfReadGuard(this.bytes, budget, bytes.length);
  }
  override parseObject(): PDFObject {
    return this.guard.object(() => {
      const object = super.parseObject();
      if (!(object instanceof PDFRawStream)) return object;
      this.guard.requireTopLevelStream();
      const type = object.dict.lookup(name("Type"));
      if (type !== name("ObjStm") && type !== name("XRef")) return object;
      const decoded = decodeStructure(object, this.budget);
      if (type === name("ObjStm")) readObjectStream(object, decoded, this.budget);
      else readXrefStream(object, decoded, this.budget);
      // Crucially, never return a structural PDFRawStream to PDFParser: doing
      // so invokes pdf-lib's unbounded internal decoder after this method.
      return object.dict;
    });
  }
  protected override parseName() { return this.guard.token(256, () => super.parseName()); }
  protected override parseString() { return this.guard.token(DOCUMENT_LIMITS.tokenBytes, () => super.parseString()); }
  protected override parseHexString() { return this.guard.token(DOCUMENT_LIMITS.tokenBytes, () => super.parseHexString()); }
  protected override parseRawInt() { return this.guard.number(() => super.parseRawInt()); }
  protected override parseRawNumber() { return this.guard.number(() => super.parseRawNumber()); }
}

export async function countPdfPages(bytes: Uint8Array, budget: InspectionBudget, maxPages: number): Promise<number> {
  let context: PDFContext;
  try { context = await new BoundedPdfParser(bytes, budget).parseDocument(); }
  catch (error) { throw budget.failure ?? error; }
  if (context.trailerInfo.Encrypt) throw new ApiError("Encrypted PDFs cannot be printed. Upload an unlocked copy.");
  const catalog = context.lookup(context.trailerInfo.Root);
  if (!(catalog instanceof PDFDict) || catalog.lookup(name("Type")) !== name("Catalog")) throw invalid();
  const stack = [{ object: catalog.lookup(name("Pages")), depth: 0 }];
  const visited = new Set<PDFDict>();
  let pages = 0;
  while (stack.length) {
    budget.chargeObjects();
    const { object, depth } = stack.pop()!;
    if (depth > DOCUMENT_LIMITS.depth) budget.reject();
    if (!(object instanceof PDFDict) || visited.has(object)) throw invalid();
    visited.add(object);
    const type = object.lookup(name("Type"));
    if (type === name("Page")) {
      if (++pages > maxPages) throw new ApiError("PDF documents must contain between 1 and 2,000 pages.");
    } else if (type === name("Pages")) {
      const kids = object.lookup(name("Kids"));
      if (!(kids instanceof PDFArray)) throw invalid();
      for (let i = kids.size() - 1; i >= 0; i--) stack.push({ object: kids.lookup(i), depth: depth + 1 });
    } else throw invalid();
  }
  if (!pages) throw new ApiError("PDF documents must contain between 1 and 2,000 pages.");
  return pages;
}
