import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, listOrdersDb, lookupOrdersDb } from "@/lib/server/repository";
import { normalizeOrderNumber, normalizePhone } from "@/lib/customer";

/**
 * GET /api/orders — operator queue list.
 * GET /api/orders?id=      — one order (id or order number).
 * GET /api/orders?phone=   — customer's own recent orders (PINs stripped).
 * GET /api/orders?number=  — find my order by its VP-#### number.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const o = await getOrderDb(id);
    return o
      ? NextResponse.json(o, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const phone = req.nextUrl.searchParams.get("phone");
  if (phone) {
    const digits = normalizePhone(phone);
    if (digits.length < 10) return NextResponse.json({ error: "Enter a valid 10-digit phone number." }, { status: 400 });
    return NextResponse.json(await lookupOrdersDb({ phone: digits }), { headers: { "Cache-Control": "no-store" } });
  }

  const number = req.nextUrl.searchParams.get("number");
  if (number) {
    return NextResponse.json(await lookupOrdersDb({ number: normalizeOrderNumber(number) }), { headers: { "Cache-Control": "no-store" } });
  }

  const orders = await listOrdersDb();
  return NextResponse.json(orders, { headers: { "Cache-Control": "no-store" } });
}
