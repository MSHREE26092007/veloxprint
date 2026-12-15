"use client";
import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "./public-config";

const { url, publicKey } = getPublicSupabaseConfig();

/** Browser Supabase client (null in local-fallback mode). */
export function createClient() {
  if (!url || !publicKey) return null;
  return createBrowserClient(url, publicKey);
}

export const isSupabaseConfigured = Boolean(url && publicKey);

