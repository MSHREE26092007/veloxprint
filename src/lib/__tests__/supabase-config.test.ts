import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  browser: { kind: "browser" },
  session: { kind: "session" },
  service: { kind: "service" },
  createBrowserClient: vi.fn(),
  createServerClient: vi.fn(),
  createServiceClient: vi.fn(),
  cookies: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createBrowserClient: sdk.createBrowserClient,
  createServerClient: sdk.createServerClient,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: sdk.createServiceClient }));
vi.mock("next/headers", () => ({ cookies: sdk.cookies }));

const variables = [
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY",
] as const;
const url = "https://example.supabase.co";
const nativePublic = "sb_publishable_test_only";
const legacyPublic = "legacy-anon-test-only";
const nativeSecret = "sb_secret_test_only";
const legacySecret = "legacy-service-role-test-only";
const localSecret = "test-only-operator-and-cron-secret-at-least-32-characters";

function configure(values: Record<string, string>) {
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  for (const variable of variables) vi.stubEnv(variable, "");
  configure({ NODE_ENV: "test", VERCEL: "", TRUST_PROXY_HEADERS: "true", VELOX_DATA_DIR: "",
    ADMIN_SECRET: localSecret, CRON_SECRET: localSecret });
  sdk.createBrowserClient.mockReturnValue(sdk.browser);
  sdk.createServerClient.mockReturnValue(sdk.session);
  sdk.createServiceClient.mockReturnValue(sdk.service);
  sdk.cookies.mockResolvedValue({ getAll: () => [], set: vi.fn() });
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("Supabase native and legacy environment variables", () => {
  it.each([
    ["native keys", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic, SUPABASE_SECRET_KEY: nativeSecret }, nativePublic, nativeSecret],
    ["legacy keys", { NEXT_PUBLIC_SUPABASE_ANON_KEY: legacyPublic, SUPABASE_SERVICE_ROLE_KEY: legacySecret }, legacyPublic, legacySecret],
    ["native public and legacy server keys", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic, SUPABASE_SERVICE_ROLE_KEY: legacySecret }, nativePublic, legacySecret],
    ["legacy public and native server keys", { NEXT_PUBLIC_SUPABASE_ANON_KEY: legacyPublic, SUPABASE_SECRET_KEY: nativeSecret }, legacyPublic, nativeSecret],
    ["native keys when both names are set", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic, NEXT_PUBLIC_SUPABASE_ANON_KEY: legacyPublic,
      SUPABASE_SECRET_KEY: nativeSecret, SUPABASE_SERVICE_ROLE_KEY: legacySecret }, nativePublic, nativeSecret],
    ["legacy keys when native values are blank", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: " \t", NEXT_PUBLIC_SUPABASE_ANON_KEY: ` ${legacyPublic} `,
      SUPABASE_SECRET_KEY: " \n", SUPABASE_SERVICE_ROLE_KEY: ` ${legacySecret} ` }, legacyPublic, legacySecret],
  ] as const)("uses %s with public and privileged clients separated", async (_label, values, publicKey, secretKey) => {
    configure({ NEXT_PUBLIC_SUPABASE_URL: ` ${url} `, ...values, VERCEL: "1" });
    const browser = await import("../supabase/client");
    const server = await import("../supabase/server");
    const { mode } = await import("../server/repository");
    const { productionMisconfig } = await import("../server/guard");

    expect(mode).toBe("supabase");
    expect(browser.isSupabaseConfigured).toBe(true);
    expect(server.isSupabaseConfigured).toBe(true);
    expect(browser.createClient()).toBe(sdk.browser);
    expect(sdk.createBrowserClient).toHaveBeenCalledWith(url, publicKey);
    expect(await server.createServerSupabase()).toBe(sdk.session);
    expect(sdk.createServerClient).toHaveBeenCalledWith(url, publicKey, expect.objectContaining({ cookies: expect.any(Object) }));
    expect(await server.createServiceSupabase()).toBe(sdk.service);
    expect(await server.createServiceSupabase()).toBe(sdk.service);
    expect(sdk.createServiceClient).toHaveBeenCalledTimes(1);
    expect(sdk.createServiceClient).toHaveBeenCalledWith(url, secretKey, {
      global: { fetch: expect.any(Function) },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    expect(productionMisconfig()).toEqual([]);
  });

  it("keeps entirely blank configuration in local mode without constructing clients", async () => {
    for (const variable of variables) vi.stubEnv(variable, " \n\t");
    const browser = await import("../supabase/client");
    const server = await import("../supabase/server");
    const { mode } = await import("../server/repository");
    const { isProductionMode, productionMisconfig } = await import("../server/guard");
    expect(mode).toBe("local");
    expect(browser.isSupabaseConfigured).toBe(false);
    expect(server.isSupabaseConfigured).toBe(false);
    expect(browser.createClient()).toBeNull();
    expect(await server.createServerSupabase()).toBeNull();
    expect(await server.createServiceSupabase()).toBeNull();
    expect(isProductionMode()).toBe(false);
    expect(productionMisconfig()).toEqual([]);
    expect(sdk.createBrowserClient).not.toHaveBeenCalled();
    expect(sdk.createServerClient).not.toHaveBeenCalled();
    expect(sdk.createServiceClient).not.toHaveBeenCalled();
  });

  it.each([
    ["URL only", { NEXT_PUBLIC_SUPABASE_URL: url }, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
    ["native public key only", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic }, "NEXT_PUBLIC_SUPABASE_URL"],
    ["legacy public key only", { NEXT_PUBLIC_SUPABASE_ANON_KEY: legacyPublic }, "NEXT_PUBLIC_SUPABASE_URL"],
    ["native secret only", { SUPABASE_SECRET_KEY: nativeSecret }, "NEXT_PUBLIC_SUPABASE_URL"],
    ["legacy secret only", { SUPABASE_SERVICE_ROLE_KEY: legacySecret }, "NEXT_PUBLIC_SUPABASE_URL"],
    ["missing URL", { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic, SUPABASE_SECRET_KEY: nativeSecret }, "NEXT_PUBLIC_SUPABASE_URL"],
    ["missing public key", { NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: nativeSecret }, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"],
    ["missing server key", { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: nativePublic }, "SUPABASE_SECRET_KEY"],
  ] as const)("rejects partial configuration (%s) without using local storage", async (_label, values, missing) => {
    configure(values);
    const server = await import("../supabase/server");
    const { mode, checkBackendHealthDb } = await import("../server/repository");
    const { isProductionMode, productionMisconfig } = await import("../server/guard");
    expect(mode).toBe("supabase");
    expect(server.isSupabaseConfigured).toBe(true);
    expect(isProductionMode()).toBe(true);
    await expect(server.createServiceSupabase()).rejects.toThrow("configuration is incomplete");
    expect(await checkBackendHealthDb()).toMatchObject({ ok: false });
    expect(sdk.createServiceClient).not.toHaveBeenCalled();
    const problems = productionMisconfig();
    expect(problems.some(problem => problem.includes(missing))).toBe(true);
    expect(problems.join(" ")).not.toContain("VELOX_DATA_DIR");
    for (const value of Object.values(values)) expect(problems.join(" ")).not.toContain(value);
  });

  it("never substitutes a server secret for a missing public client key", async () => {
    configure({ NEXT_PUBLIC_SUPABASE_URL: url, SUPABASE_SECRET_KEY: nativeSecret, SUPABASE_SERVICE_ROLE_KEY: legacySecret });
    const browser = await import("../supabase/client");
    const server = await import("../supabase/server");
    expect(browser.createClient()).toBeNull();
    expect(await server.createServerSupabase()).toBeNull();
    expect(sdk.createBrowserClient).not.toHaveBeenCalled();
    expect(sdk.createServerClient).not.toHaveBeenCalled();
    expect(sdk.cookies).not.toHaveBeenCalled();
  });

  it("reports missing hosted storage on Vercel even when no Supabase values are set", async () => {
    vi.stubEnv("VERCEL", "1");
    const { productionMisconfig } = await import("../server/guard");
    expect(productionMisconfig()).toEqual([
      "Vercel requires Supabase database and private storage; local SQLite cannot persist on serverless hosting.",
    ]);
  });
});

it("only shares a valid public Supabase project reference", async () => {
  const { publicProjectRef } = await import("../supabase/public-config");
  const ref = "abcdefghijklmnopqrst";
  const domain = ref + ".supabase.co";
  expect(publicProjectRef("https://" + domain + "/")).toBe(ref);
  for (const value of [undefined, "https://user:secret@" + domain, "https://" + domain + "?key=private", "other"])
    expect(publicProjectRef(value)).toBeNull();
});
