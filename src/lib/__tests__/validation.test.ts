import { describe, it, expect, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { crc32, deflateSync } from "node:zlib";
import { validateOrderForm, readOrderForm } from "../server/validation";
import { DOCUMENT_LIMITS } from "../server/document-limits";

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

function pdfFile(bytes: Uint8Array): File {
  return new File([new Uint8Array(bytes)], "fixture.pdf", { type: "application/pdf" });
}

function pdfStream(dictionary: string, contents: Uint8Array): Buffer {
  return Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${contents.length} >>\nstream\n`), contents, Buffer.from("\nendstream")]);
}

function plainPdf(extra: Buffer[] = [], pages = "<< /Type /Pages /Kids [3 0 R] /Count 1 >>"): Buffer {
  const objects = [Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"), Buffer.from(pages),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>"), ...extra];
  const parts = [Buffer.from("%PDF-1.7\n")];
  const offsets = [0];
  let offset = parts[0].length;
  objects.forEach((object, i) => {
    offsets.push(offset);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    parts.push(part); offset += part.length;
  });
  parts.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
    offsets.slice(1).map(value => `${String(value).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(parts);
}

function objectStream(body: string | Buffer, dictionary = "/Filter /FlateDecode", encode: (bytes: Buffer) => Buffer = deflateSync): Buffer {
  const raw = Buffer.concat([Buffer.from("99 0 "), Buffer.from(body)]);
  return pdfStream(`/Type /ObjStm /N 1 /First 5 ${dictionary}`, encode(raw));
}

function ascii85(bytes: Buffer): Buffer {
  let output = "";
  for (let offset = 0; offset < bytes.length; offset += 4) {
    const block = Buffer.alloc(4);
    const length = Math.min(4, bytes.length - offset);
    bytes.copy(block, 0, offset, offset + length);
    let value = block.readUInt32BE(0);
    const encoded = Array<string>(5);
    for (let i = 4; i >= 0; i--) { encoded[i] = String.fromCharCode(value % 85 + 33); value = Math.floor(value / 85); }
    output += encoded.slice(0, length + 1).join("");
  }
  return Buffer.from(output + "~>");
}

function pngChunk(type: string, bytes: Buffer): Buffer {
  const header = Buffer.alloc(8), crc = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length); header.write(type, 4, "ascii");
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), bytes])));
  return Buffer.concat([header, bytes, crc]);
}

function png(width: number, height: number, raw: Buffer, options: { color?: number; bits?: number; interlaced?: boolean; suffix?: Buffer } = {}): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  header[8] = options.bits ?? 8; header[9] = options.color ?? 6; header[12] = options.interlaced ? 1 : 0;
  const palette = header[9] === 3 ? [pngChunk("PLTE", Buffer.alloc((2 ** header[8]) * 3))] : [];
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header), ...palette,
    pngChunk("IDAT", Buffer.concat([deflateSync(raw), options.suffix ?? Buffer.alloc(0)])), pngChunk("IEND", Buffer.alloc(0))]);
}

function pngFile(bytes: Buffer): File { return new File([new Uint8Array(bytes)], "fixture.png", { type: "image/png" }); }

async function multipleInput(file: File, count: number): Promise<FormData> {
  const form = await input({}, file);
  const meta = JSON.parse(form.get("meta") as string);
  const original = meta.items[0];
  meta.items = Array.from({ length: count }, (_, i) => ({ ...original, id: `file-${i}` }));
  form.set("meta", JSON.stringify(meta)); form.delete("file_client-file");
  meta.items.forEach((item: { id: string }) => form.append("file_" + item.id, file));
  return form;
}

describe("server document validation", () => {
  it("handles multiline delivery addresses and validates the expected amount", async () => {
    const form = await input();
    const meta = JSON.parse(String(form.get("meta")));
    form.set("meta", JSON.stringify({ ...meta, fulfillmentType: "delivery", deliveryAddress: "Flat 12\nNorth Road", expectedTotalPaise: 1234 }));
    expect(await validateOrderForm(form)).toMatchObject({ deliveryAddress: "Flat 12, North Road", expectedTotalPaise: 1234 });
    for (const expectedTotalPaise of ["1234", -1, 0.1, null]) {
      form.set("meta", JSON.stringify({ ...meta, expectedTotalPaise }));
      await expect(validateOrderForm(form)).rejects.toThrow("Invalid order estimate");
    }
  });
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

  it("reads ordinary uncompressed objects and a standard xref table", async () => {
    expect((await validateOrderForm(await input({}, pdfFile(plainPdf())))).items[0].detectedPages).toBe(1);
  });

  it.each([
    ["ASCIIHex + Flate", "/Filter [/ASCIIHexDecode /FlateDecode]", (bytes: Buffer) => Buffer.from(deflateSync(bytes).toString("hex") + ">")],
    ["ASCII85", "/Filter /ASCII85Decode", ascii85],
    ["RunLength literal and repeated runs", "/Filter /RunLengthDecode", (bytes: Buffer) => Buffer.concat([
      Buffer.from([4]), bytes.subarray(0, 5), Buffer.from([129, 32]),
      Buffer.from([bytes.length - 6]), bytes.subarray(5), Buffer.from([128]),
    ])],
    ["unfiltered", "", (bytes: Buffer) => bytes],
  ] as const)("reads a bounded %s object stream", async (_label, dictionary, encode) => {
    const file = pdfFile(plainPdf([objectStream("<< /Value 12 >>", dictionary, encode)]));
    expect((await validateOrderForm(await input({}, file))).items[0].detectedPages).toBe(1);
  });

  it("keeps allocation proportional to decoded data for many tiny RunLength streams", async () => {
    const encode = (bytes: Buffer) => Buffer.concat([Buffer.from([bytes.length - 1]), bytes, Buffer.from([128])]);
    const streams = Array.from({ length: 32 }, () => objectStream("null", "/Filter /RunLengthDecode", encode));
    const form = await input({}, pdfFile(plainPdf(streams)));
    // Observe actual allocation requests during complete PDF validation. The
    // former 2 MiB backing buffer per 9-byte output allocated 64 MiB here.
    const allocate = vi.spyOn(Buffer, "alloc");
    try {
      expect((await validateOrderForm(form)).items[0].detectedPages).toBe(1);
      const allocatedBytes = allocate.mock.calls.reduce((total, [size]) => total + size, 0);
      expect(allocatedBytes).toBeGreaterThanOrEqual(32 * 9);
      expect(allocatedBytes).toBeLessThan(32 * 1024);
    } finally { allocate.mockRestore(); }
  });

  it("rejects malformed RunLength streams before allocating decoded output", async () => {
    for (const encoded of [Buffer.from([3, 1, 2]), Buffer.from([255]), Buffer.from([128, 0])]) {
      const stream = pdfStream("/Type /ObjStm /N 1 /First 5 /Filter /RunLengthDecode", encoded);
      const form = await input({}, pdfFile(plainPdf([stream])));
      const allocate = vi.spyOn(Buffer, "alloc");
      try {
        await expect(validateOrderForm(form)).rejects.toThrow("could not be read");
        expect(allocate.mock.calls.reduce((total, [size]) => total + size, 0)).toBe(0);
      } finally { allocate.mockRestore(); }
    }
  });

  it("reads a Flate xref stream with PNG Up prediction", async () => {
    // 5 entries, W=[1,2,1]; one PNG filter byte per 4-byte row.
    const records = Buffer.from([0, 0, 0, 255, 1, 0, 9, 0, 1, 0, 58, 0, 1, 0, 115, 0, 1, 0, 186, 0]);
    const predicted = Buffer.alloc(25);
    for (let row = 0; row < 5; row++) {
      predicted[row * 5] = 2;
      for (let col = 0; col < 4; col++) predicted[row * 5 + col + 1] = (records[row * 4 + col] - (row ? records[(row - 1) * 4 + col] : 0)) & 255;
    }
    const xref = pdfStream("/Type /XRef /Size 5 /W [1 2 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 4 >>", deflateSync(predicted));
    expect((await validateOrderForm(await input({}, pdfFile(plainPdf([xref]))))).items[0].detectedPages).toBe(1);
  });

  it("rejects a tiny compressed object stream that expands beyond the stream cap", async () => {
    const stream = objectStream(Buffer.concat([Buffer.alloc(DOCUMENT_LIMITS.pdfStreamBytes, 32), Buffer.from("null")]));
    const file = pdfFile(plainPdf([stream]));
    expect(file.size).toBeLessThan(5000);
    await expect(validateOrderForm(await input({}, file))).rejects.toMatchObject({ status: 413 });
  });

  it("shares the PDF decompression budget across all files in an order", async () => {
    const stream = objectStream(Buffer.concat([Buffer.alloc(DOCUMENT_LIMITS.pdfStreamBytes - 9, 32), Buffer.from("null")]));
    const file = pdfFile(plainPdf([stream]));
    expect((await validateOrderForm(await input({}, file))).items[0].detectedPages).toBe(1);
    await expect(validateOrderForm(await multipleInput(file, 17))).rejects.toMatchObject({ status: 413 });
  });

  it.each([
    ["direct arrays", false, "[".repeat(100) + "null" + "]".repeat(100)],
    ["direct dictionaries", false, "<< /Next ".repeat(100) + "null" + ">>".repeat(100)],
    ["compressed arrays", true, "[".repeat(100) + "null" + "]".repeat(100)],
    ["compressed dictionaries", true, "<< /Next ".repeat(100) + "null" + ">>".repeat(100)],
  ] as const)("rejects deeply nested %s before recursive allocation", async (_label, compressed, body) => {
    const file = pdfFile(plainPdf([compressed ? objectStream(body) : Buffer.from(body)]));
    await expect(validateOrderForm(await input({}, file))).rejects.toMatchObject({ status: 413 });
  });

  it("bounds wide arrays and oversized literal tokens as well as nesting", async () => {
    for (const body of ["[" + "0 ".repeat(50_001) + "]", "(" + "x".repeat(DOCUMENT_LIMITS.tokenBytes + 1) + ")"]) {
      await expect(validateOrderForm(await input({}, pdfFile(plainPdf([objectStream(body)]))))).rejects.toMatchObject({ status: 413 });
    }
  });

  it("rejects cyclic page trees without recursively traversing them", async () => {
    const file = pdfFile(plainPdf([], "<< /Type /Pages /Kids [2 0 R] /Count 1 >>"));
    await expect(validateOrderForm(await input({}, file))).rejects.toThrow("could not be read");
  });

  it("bounds deeply nested page trees made from indirect references", async () => {
    const trees = Array.from({ length: 70 }, (_, index) => Buffer.from(`<< /Type /Pages /Count 1 /Kids [${index === 69 ? 3 : index + 5} 0 R] >>`));
    const file = pdfFile(plainPdf(trees, "<< /Type /Pages /Kids [4 0 R] /Count 1 >>"));
    await expect(validateOrderForm(await input({}, file))).rejects.toMatchObject({ status: 413 });
  });

  it("rejects oversized xref entry counts before allocating entries", async () => {
    const xref = pdfStream("/Type /XRef /Size 2147483647 /W [1 2 1] /Root 1 0 R /Filter /FlateDecode", deflateSync(Buffer.alloc(4)));
    await expect(validateOrderForm(await input({}, pdfFile(plainPdf([xref]))))).rejects.toMatchObject({ status: 413 });
  });

  it("rejects malformed compressed-object offsets and unsupported structural filters", async () => {
    const badOffsets = pdfStream("/Type /ObjStm /N 2 /First 10 /Filter /FlateDecode", deflateSync(Buffer.from("9 0 10 0 null")));
    await expect(validateOrderForm(await input({}, pdfFile(plainPdf([badOffsets]))))).rejects.toThrow("could not be read");
    const lzw = objectStream("null", "/Filter /LZWDecode", bytes => bytes);
    await expect(validateOrderForm(await input({}, pdfFile(plainPdf([lzw]))))).rejects.toThrow("unsupported structural compression");
  });

  it.each([
    ["RGBA", 2, 3, 27, {}],
    ["1-bit greyscale", 5, 2, 4, { color: 0, bits: 1 }],
    ["indexed", 3, 2, 4, { color: 3, bits: 2 }],
    ["16-bit RGB", 2, 2, 26, { color: 2, bits: 16 }],
    ["16-bit greyscale alpha", 2, 1, 9, { color: 4, bits: 16 }],
    ["Adam7", 7, 9, 271, { interlaced: true }],
    ["Adam7 with empty passes", 1, 1, 5, { interlaced: true }],
  ] as const)("validates %s PNG scanlines without allocating a raster", async (_label, width, height, size, options) => {
    const file = pngFile(png(width, height, Buffer.alloc(size), options));
    expect((await validateOrderForm(await input({}, file))).items[0].detectedPages).toBe(1);
  });

  it("stops PNG inflation that exceeds the declared scanline size", async () => {
    const file = pngFile(png(1, 1, Buffer.alloc(2 * 1024 * 1024)));
    expect(file.size).toBeLessThan(3000);
    await expect(validateOrderForm(await input({}, file))).rejects.toMatchObject({ status: 413 });
  });

  it("rejects a highly compressed image with excessive dimensions before inflation", async () => {
    const file = pngFile(png(10_000, 4000, Buffer.alloc(0)));
    await expect(validateOrderForm(await input({}, file))).rejects.toThrow("8 megapixels");
  });

  it("shares image decoded-size reservations across files even for low-bit-depth PNGs", async () => {
    const file = pngFile(png(1000, 1000, Buffer.alloc(126_000), { color: 0, bits: 1 }));
    expect(file.size).toBeLessThan(1000);
    expect((await validateOrderForm(await input({}, file))).items[0].detectedPages).toBe(1);
    await expect(validateOrderForm(await multipleInput(file, 9))).rejects.toMatchObject({ status: 413 });
  });

  it("rejects invalid PNG CRCs, filter bytes, truncated scanlines and trailing zlib data", async () => {
    const checksum = png(1, 1, Buffer.alloc(5)); checksum[29] ^= 1;
    const fixtures = [checksum, png(1, 1, Buffer.from([5, 0, 0, 0, 0])), png(1, 1, Buffer.alloc(4)),
      png(1, 1, Buffer.alloc(5), { suffix: Buffer.from("extra") }), png(1, 1, Buffer.alloc(5)).subarray(0, -1)];
    for (const bytes of fixtures) await expect(validateOrderForm(await input({}, pngFile(bytes)))).rejects.toThrow("could not be read");
  });

  it("rejects a truncated zlib stream and nonconsecutive PNG image data chunks", async () => {
    const header = png(1, 1, Buffer.alloc(5)).subarray(0, 33);
    const data = deflateSync(Buffer.alloc(5));
    const ending = pngChunk("IEND", Buffer.alloc(0));
    const fixtures = [
      Buffer.concat([header, pngChunk("IDAT", data.subarray(0, -2)), ending]),
      Buffer.concat([header, pngChunk("IDAT", data.subarray(0, 4)), pngChunk("tEXt", Buffer.from("key\0value")), pngChunk("IDAT", data.subarray(4)), ending]),
    ];
    for (const bytes of fixtures) await expect(validateOrderForm(await input({}, pngFile(bytes)))).rejects.toThrow("could not be read");
  });
});
