import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { createServiceSupabase } from "@/lib/supabase/server";
import { MAX_FILE_BYTES } from "@/lib/pdfParser";
import { pendingProof, upiTransactionId } from "@/lib/upi-proof";
import type { Order } from "@/types/print";
import { ApiError } from "./http";
import { BUCKET, mode, saveProofReference } from "./repository";

export async function cleanScreenshot(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size) throw new ApiError("Choose a payment screenshot.");
  if (file.size > MAX_FILE_BYTES) throw new ApiError("Choose a screenshot of 4 MB or less.", 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const png = file.type === "image/png" && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg = file.type === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new ApiError("Upload a PNG or JPEG screenshot.", 415);
  try {
    // Re-encode a single, bounded raster. Original names, EXIF and other
    // metadata never reach storage or the operator's browser.
    const image = sharp(bytes, { limitInputPixels: 16_000_000, failOn: "warning" });
    const meta = await image.metadata();
    if (meta.format !== (png ? "png" : "jpeg") || (meta.pages ?? 1) !== 1) throw new Error();
    return await image.rotate().resize({ width: 2000, height: 2400, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#fff" }).jpeg({ quality: 88 }).toBuffer();
  } catch {
    throw new ApiError("This screenshot could not be read. Try a smaller PNG or JPEG.");
  }
}

const folder = "upi-proofs";
async function proofBucket() {
  const client = await createServiceSupabase();
  if (!client) throw new Error("Private storage unavailable");
  return client.storage.from(BUCKET);
}
async function localFolder() {
  const { UPLOADS_DIR } = await import("./db");
  return path.join(/*turbopackIgnore: true*/ UPLOADS_DIR, "..", folder);
}

// Keys are derived only from a server-issued order ID and random version.
function fileName(orderId: string, version: string) {
  if (!/^[a-f0-9-]{36}$/.test(orderId) || !/^[a-f0-9]{32}$/.test(version)) throw new ApiError("Invalid screenshot.", 400);
  return orderId + "_" + version + ".jpg";
}

async function storeProof(name: string, bytes: Buffer) {
  if (mode === "local") {
    const directory = await localFolder();
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return writeFile(path.join(directory, name), bytes, { flag: "wx", mode: 0o600 });
  }
  const { error } = await (await proofBucket()).upload(folder + "/" + name, bytes, {
    contentType: "image/jpeg", cacheControl: "0", upsert: false,
  });
  if (error) throw new ApiError("Could not save the screenshot. Try again in a moment.", 503);
}

export async function readProof(orderId: string, version: string) {
  const name = fileName(orderId, version);
  if (mode === "local") return new Uint8Array(await readFile(path.join(await localFolder(), name)));
  const { data, error } = await (await proofBucket()).download(folder + "/" + name);
  if (error) throw new ApiError("Could not load the screenshot. Refresh and try again.", 503);
  return data;
}

export async function discardProof(orderId: string, version: string) {
  try {
    const name = fileName(orderId, version);
    if (mode === "local") await unlink(path.join(await localFolder(), name));
    else {
      const bucket = await proofBucket();
      const key = folder + "/" + name;
      const { data, error } = await bucket.remove([key]);
      if (error) throw error;
      if (!data?.some(file => file.name === key)) {
        const result = await bucket.exists(key);
        if (result.data !== false) throw new Error("Screenshot removal is pending");
      }
    }
    return true;
  } catch {
    // A failed delete must not roll back or misreport a confirmed payment.
    console.error("UPI screenshot cleanup pending", { orderId });
    return false;
  }
}

export async function submitProof(order: Order, form: FormData) {
  const previous = pendingProof(order);
  if ((form.get("previousVersion") ?? undefined) !== previous?.version || (order.paymentRef && !previous))
    throw new ApiError("Payment details changed. Reopen your order pass before trying again.", 409);
  const transactionId = upiTransactionId(form.get("transactionId"));
  if (!transactionId || form.getAll("transactionId").length !== 1)
    throw new ApiError("Enter a UPI transaction ID of 6–64 letters, digits, hyphens or underscores.");
  if (form.getAll("screenshot").length !== 1) throw new ApiError("Select one payment screenshot.");
  const bytes = await cleanScreenshot(form.get("screenshot"));
  const version = randomBytes(16).toString("hex");
  await storeProof(fileName(order.id, version), bytes);
  // An ambiguous database timeout can follow a committed write. Delete only
  // after a known mismatch, leaving any unlinked files to scheduled cleanup.
  const saved = await saveProofReference(order.id, order.paymentRef, `upi-proof-v1:${version}:${transactionId}`);
  if (!saved) {
    await discardProof(order.id, version);
    throw new ApiError("Payment details changed. Reopen your order pass before trying again.", 409);
  }
  if (previous) await discardProof(order.id, previous.version);
  return { version, transactionId };
}

// Retry failed removals, including interrupted uploads. Never remove a current
// proof, even if the shop takes several days to review it.
export async function purgeUnlinkedProofs() {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const candidates: string[] = [];
  const sb = await createServiceSupabase();
  if (sb) {
    const bucket = sb.storage.from(BUCKET);
    let cursor: string | undefined;
    do {
      const { data, error } = await bucket.listV2({ prefix: folder + "/", limit: 100, cursor });
      if (error) throw error;
      for (const entry of data.objects) {
        if (Date.parse(entry.created_at) < cutoff)
          candidates.push((entry.key ?? entry.name).replace(/^upi-proofs\//, ""));
      }
      if (!data.hasNext) break;
      if (!data.nextCursor || cursor === data.nextCursor) throw new Error("Incomplete screenshot listing");
      cursor = data.nextCursor;
    } while (cursor);
  } else if (mode === "local") {
    const dir = await localFolder();
    const entries = await readdir(dir).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const name of entries) {
      const file = await stat(path.join(dir, name)).catch(() => null);
      if (file?.isFile() && file.mtimeMs < cutoff) candidates.push(name);
    }
  } else throw new Error("Private storage unavailable");

  let failed = 0;
  for (let i = 0; i < candidates.length; i += 50) {
    const batch = candidates.slice(i, i + 50).flatMap(name => {
      const match = /^([a-f0-9-]{36})_([a-f0-9]{32})\.jpg$/.exec(name);
      return match ? [{ id: match[1], version: match[2] }] : [];
    });
    if (!batch.length) continue;
    const refs = new Map<string, string | null>();
    if (sb) {
      const { data, error } = await sb.from("orders").select("id,payment_ref").in("id", batch.map(entry => entry.id));
      if (error) throw error;
      for (const row of data) refs.set(row.id, row.payment_ref);
    } else {
      const db = (await import("./db")).default;
      const lookup = db.prepare<[string], { payment_ref: string | null }>("SELECT payment_ref FROM orders WHERE id=?");
      for (const { id } of batch) refs.set(id, lookup.get(id)?.payment_ref ?? null);
    }
    for (const { id, version } of batch) {
      if (refs.get(id)?.startsWith("upi-proof-v1:" + version + ":")) continue;
      if (!(await discardProof(id, version))) failed++;
    }
  }
  return failed;
}
