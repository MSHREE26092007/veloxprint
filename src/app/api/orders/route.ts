import { NextRequest, NextResponse } from "next/server";
import { getOrderDb, listOrdersDb } from "@/lib/server/repository";

/** GET /api/orders — list (operator queue) · GET /api/orders?id= — one order (by id or order number). */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (id) {
    const o = await getOrderDb(id);
    return o
      ? NextResponse.json(o, { headers: { "Cache-Control": "no-store" } })
      : NextResponse.json({ error: "Order not found" }, { status: 404 });
  }
  const orders = await listOrdersDb();
  return NextResponse.json(orders, { headers: { "Cache-Control": "no-store" } });
}
