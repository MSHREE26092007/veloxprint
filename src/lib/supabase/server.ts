import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/** Server (anon, RLS-bound) Supabase client — null when unconfigured. */
export async function createServerSupabase() {
  if (!url || !anon) return null;
  const cookieStore = await cookies();
  return createServerClient(url, anon, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try { list.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); }
        catch { /* called from Server Component — middleware-refresh handles it */ }
      },
    },
  });
}

/**
 * Service-role client for trusted server ops (webhook payment flips, file
 * purge, signed URLs for operators). Bypasses RLS — server-only, never expose.
 * Falls back to the anon client when no service key is set (dev).
 */
export async function createServiceSupabase() {
  const key = serviceKey ?? anon;
  if (!url || !key) return null;
  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try { list.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); }
        catch {}
      },
    },
  });
}

export const isSupabaseConfigured = Boolean(url && anon);
