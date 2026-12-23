import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseConfig } from "./config";
import { getPublicSupabaseConfig } from "./public-config";

/** Partial configuration fails closed instead of silently selecting SQLite. */
export const isSupabaseConfigured = getSupabaseConfig().configured;

export async function createServerSupabase() {
  const { url, publicKey } = getPublicSupabaseConfig();
  if (!url || !publicKey) return null;
  const cookieStore = await cookies();
  return createServerClient(url, publicKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try { list.forEach(({ name, value, options }) => cookieStore.set(name, value, options)); }
        catch { /* Server Components cannot set cookies. */ }
      },
    },
  });
}

let service: SupabaseClient | null = null;

/** Privileged operations never inherit browser cookies or fall back to an anon key. */
export async function createServiceSupabase(): Promise<SupabaseClient | null> {
  if (!isSupabaseConfigured) return null;
  const { url, publicKey, secretKey } = getSupabaseConfig();
  if (!url || !publicKey || !secretKey) {
    throw new Error("Supabase configuration is incomplete: set the URL, a public publishable or anon key, and a server-only secret or service role key.");
  }
  service ??= createClient(url, secretKey, {
    global: { fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return service;
}
