import { connection, NextResponse } from "next/server";
import { publicPaymentConfig } from "@/lib/server/payments";

export async function GET() {
  await connection();
  return NextResponse.json(publicPaymentConfig(), { headers: { "Cache-Control": "no-store" } });
}

