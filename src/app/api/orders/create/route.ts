import { NextRequest, NextResponse } from "next/server";
import { createOrderDb } from "@/lib/server/repository";
import { MAX_FILE_BYTES } from "@/lib/pdfParser";
import type { OrderItem } from "@/types/print";

/** Basic abuse guard: max 10 orders per IP per 10 minutes (in-memory, per instance). */
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const window = hits.get(ip)?.filter(t => now - t < 10 * 60_000) ?? [];
  window.push(now);
  hits.set(ip, window);
  return window.length > 10;
}

/**
 * POST /api/orders/create
 * multipart: `meta` JSON = { customerName, customerPhone, hubId, fulfillmentType,
 * deliveryAddress, items[] } + `file_<itemId>` uploads.
 * Server generates order number + 4-digit PIN, recomputes price, stores files.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  if (rateLimited(ip)) return NextResponse.json({ error: "Too many orders from this connection. Wait a few minutes and try again." }, { status: 429 });

  const form = await req.formData();
  const metaRaw = form.get("meta");
  if (typeof metaRaw !== "string") return bad("Missing order metadata");

  let meta: {
    customerName: string; customerPhone: string; hubId: string | null;
    fulfillmentType: "pickup" | "delivery"; deliveryAddress: string | null;
    items: Omit<OrderItem, "orderId" | "storagePath" | "isFilePurged">[];
  };
  try { meta = JSON.parse(metaRaw); } catch { return bad("Bad metadata JSON"); }

  if (!meta.customerName?.trim()) return bad("Customer name is required");
  if ((meta.customerPhone ?? "").replace(/\D/g, "").length < 10) return bad("Valid 10-digit phone required");
  if (!Array.isArray(meta.items) || !meta.items.length) return bad("No files in order");
  if (meta.fulfillmentType === "delivery" && !meta.deliveryAddress?.trim()) return bad("Delivery address required");

  const files: { itemId: string; name: string; bytes: Buffer }[] = [];
  for (const [key, val] of form.entries()) {
    if (!key.startsWith("file_") || !(val instanceof File)) continue;
    if (val.size > MAX_FILE_BYTES) return bad(`"${val.name}" exceeds 50MB`);
    files.push({ itemId: key.slice(5), name: val.name, bytes: Buffer.from(await val.arrayBuffer()) });
  }

  try {
    const order = await createOrderDb({ ...meta, files });
    return NextResponse.json(order, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not create order" }, { status: 500 });
  }
}

function bad(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}
