/** Keep explicit NEXT_PUBLIC_ reads so Next.js can inline them in the browser. */
export function getPublicSupabaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim()
    || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  return { url, publicKey };
}

/** A project reference can be shared. Never include credentials, paths or query strings. */
export function publicProjectRef(url: string | undefined): string | null {
  return url?.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/)?.[1] ?? null;
}
