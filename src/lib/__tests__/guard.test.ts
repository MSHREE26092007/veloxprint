import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/repository", () => ({ getOrderAccessHashDb: vi.fn(), consumeRateLimitDb: vi.fn() }));
import { isOperatorAuthorized, isOrderAuthorized, hashOrderAccess, newOrderAccess, enforceRateLimit, isCronAuthorized } from "../server/guard";
import { getOrderAccessHashDb, consumeRateLimitDb } from "../server/repository";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });
const req = (headers: Record<string, string> = {}) => new Request("http://localhost", { headers });
const secret = "test-only-operator-key-with-at-least-32-characters";

describe("private order and operator access", () => {
  it("does not unlock operator APIs just because Supabase is absent", () => {
    vi.stubEnv("ADMIN_SECRET", ""); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    expect(isOperatorAuthorized(req())).toBe(false);
  });
  it("requires a real operator key", () => {
    vi.stubEnv("ADMIN_SECRET", secret);
    expect(isOperatorAuthorized(req({ "x-velox-admin": "wrong" }))).toBe(false);
    expect(isOperatorAuthorized(req({ "x-velox-admin": secret }))).toBe(true);
  });
  it("refuses example and weak keys", () => {
    vi.stubEnv("ADMIN_SECRET", "short"); expect(isOperatorAuthorized(req({ "x-velox-admin": "short" }))).toBe(false);
    vi.stubEnv("ADMIN_SECRET", "change-me-to-a-long-random-string-1234");
    expect(isOperatorAuthorized(req({ "x-velox-admin": "change-me-to-a-long-random-string-1234" }))).toBe(false);
  });
  it("uses a random capability whose stored hash does not reveal it", async () => {
    vi.stubEnv("ADMIN_SECRET", "");
    const access = newOrderAccess();
    expect(access.token).toHaveLength(43); expect(access.hash).toHaveLength(64);
    expect(hashOrderAccess(access.token)).toBe(access.hash);
    vi.mocked(getOrderAccessHashDb).mockResolvedValue(access.hash);
    expect(await isOrderAuthorized(req({ "x-velox-order": access.token }), "order-id")).toBe(true);
    expect(await isOrderAuthorized(req({ "x-velox-order": newOrderAccess().token }), "order-id")).toBe(false);
    expect(await isOrderAuthorized(req(), "order-id")).toBe(false);
  });
  it("honours shared rate limits and supplies retry-after", async () => {
    vi.mocked(consumeRateLimitDb).mockResolvedValue({ allowed: false, retryAfter: 60 });
    const response = await enforceRateLimit(req(), "recovery", { limit: 5, windowMs: 60_000 });
    expect(response?.status).toBe(429); expect(response?.headers.get("retry-after")).toBe("60");
  });
  it("does not let client-supplied IP headers create fresh budgets by default", async () => {
    vi.stubEnv("VERCEL", ""); vi.stubEnv("TRUST_PROXY_HEADERS", "false");
    vi.mocked(consumeRateLimitDb).mockResolvedValue({ allowed: true, retryAfter: 0 });
    for (const address of ["203.0.113.1", "203.0.113.2"])
      await enforceRateLimit(req({ "x-forwarded-for": address, "x-real-ip": address, "x-vercel-forwarded-for": address }), "recover", { limit: 5, windowMs: 60_000 });
    expect(vi.mocked(consumeRateLimitDb).mock.calls[0][0]).toBe(vi.mocked(consumeRateLimitDb).mock.calls[1][0]);
  });
  it("uses Vercel's verified address without falling back to a forged header", async () => {
    vi.stubEnv("VERCEL", "1"); vi.stubEnv("TRUST_PROXY_HEADERS", "false");
    vi.mocked(consumeRateLimitDb).mockResolvedValue({ allowed: true, retryAfter: 0 });
    for (const spoofed of ["203.0.113.1", "203.0.113.2"])
      await enforceRateLimit(req({ "x-forwarded-for": spoofed, "x-vercel-forwarded-for": "198.51.100.1" }), "recover", { limit: 5, windowMs: 60_000 });
    expect(vi.mocked(consumeRateLimitDb).mock.calls[0][0]).toBe(vi.mocked(consumeRateLimitDb).mock.calls[1][0]);
    await enforceRateLimit(req({ "x-vercel-forwarded-for": "198.51.100.2" }), "recover", { limit: 5, windowMs: 60_000 });
    expect(vi.mocked(consumeRateLimitDb).mock.calls[0][0]).not.toBe(vi.mocked(consumeRateLimitDb).mock.calls[2][0]);
  });
  it("requires a single trusted proxy address and canonicalizes IPv6", async () => {
    vi.stubEnv("VERCEL", ""); vi.stubEnv("TRUST_PROXY_HEADERS", "true");
    vi.mocked(consumeRateLimitDb).mockResolvedValue({ allowed: true, retryAfter: 0 });
    for (const address of ["2001:db8:0:0::1", "2001:db8::1", "spoofed, 203.0.113.1", "invalid"])
      await enforceRateLimit(req({ "x-forwarded-for": address }), "recover", { limit: 5, windowMs: 60_000 });
    const calls = vi.mocked(consumeRateLimitDb).mock.calls;
    expect(calls[0][0]).toBe(calls[1][0]);
    expect(calls[2][0]).toBe(calls[3][0]);
    expect(calls[0][0]).not.toBe(calls[2][0]);
  });
  it("keeps scheduled deletion private", () => {
    vi.stubEnv("CRON_SECRET", secret);
    expect(isCronAuthorized(req())).toBe(false);
    expect(isCronAuthorized(req({ authorization: "Bearer " + secret }))).toBe(true);
  });
});
