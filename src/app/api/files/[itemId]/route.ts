import { NextRequest, NextResponse } from "next/server";
import { localFileBytes, mode, signedFileUrl } from "@/lib/server/repository";
import { isOperatorAuthorized } from "@/lib/server/guard";
import { apiError, json } from "@/lib/server/http";

export async function GET(req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
  try {
    if (!isOperatorAuthorized(req)) return json({ error: "Unlock the shop terminal to print documents." }, 401);
    const { itemId } = await params;
    if (!/^[a-f\d-]{36}$/i.test(itemId)) return json({ error: "Invalid document identifier." }, 400);
    if (mode === "supabase") {
      const url = await signedFileUrl(itemId);
      if (!url) return json({ error: "Document is unavailable or has been deleted." }, 404);
      if (req.nextUrl.searchParams.get("signed") === "1") return json({ url });
      return NextResponse.redirect(url, { headers: { "Cache-Control": "no-store" } });
    }
    const file = await localFileBytes(itemId);
    if (!file) return json({ error: "Document is unavailable or has been deleted." }, 404);
    const ext = file.name.split(".").pop()?.toLowerCase();
    const mime = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : "image/jpeg";
    const fallback = file.name.replace(/[^\w.\-]/g, "_");
    return new NextResponse(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": mime, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "attachment; filename=\"" + fallback + "\"; filename*=UTF-8''" + encodeURIComponent(file.name),
      },
    });
  } catch (error) { return apiError(error); }
}

