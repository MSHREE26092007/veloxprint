/** Instagram footer link derivation — pure so it can be tested. */

export interface InstagramLink {
  url: string | null;
  label: string;
}

/**
 * Build the footer link from env values.
 * - full URL wins over the handle
 * - "@shop" and "shop" both normalize to @shop
 * - nothing configured → null (footer link hidden, never a dead link)
 */
export function instagramLink(rawHandle?: string | null, rawUrl?: string | null): InstagramLink {
  const handle = (rawHandle ?? "").trim().replace(/^@+/, "").trim();
  const explicit = (rawUrl ?? "").trim();

  if (explicit && /^https?:\/\//i.test(explicit)) {
    const label = handle ? `@${handle}` : "us on Instagram";
    return { url: explicit, label };
  }
  if (handle && /^[A-Za-z0-9._]{1,30}$/.test(handle)) {
    return { url: `https://instagram.com/${handle}`, label: `@${handle}` };
  }
  return { url: null, label: "us on Instagram" };
}
