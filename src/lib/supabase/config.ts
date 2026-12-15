import "server-only";
import { getPublicSupabaseConfig } from "./public-config";

/** Native integration keys take precedence over their legacy equivalents. */
export function getSupabaseConfig() {
  const { url, publicKey } = getPublicSupabaseConfig();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim()
    || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return { url, publicKey, secretKey, configured: Boolean(url || publicKey || secretKey) };
}
