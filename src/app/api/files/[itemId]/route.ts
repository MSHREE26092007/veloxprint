import { NextRequest, NextResponse } from "next/server";
import { localFileBytes, mode, signedFileUrl } from "@/lib/server/repository";

/**
 * GET /api/files/<itemId> — operator download/print.
 * Supabase mode → 302 to a 60-second signed URL (private bucket).
 * Local mode    → streams the stored bytes.
 * Purged files → 404.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;

  if (mode === "supabase") {
    const url = await signedFileUrl(itemId);
    if (!url) return NextResponse.json({ error: "File not available (purged or missing)" }, { status: 404 });
    return NextResponse.redirect(url);
  }

  const file = localFileBytes(itemId);
  if (!file) return NextResponse.json({ error: "File not available (purged or missing)" }, { status: 404 });
  const ext = file.name.split(".").pop()?.toLowerCase();
  const type = ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png"
    : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : "application/octet-stream";
  return new NextResponse(new Uint8Array(file.bytes), {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${file.name.replace(/"/g, "")}"`,
      "Cache-Control": "no-store",
    },
  });
}
