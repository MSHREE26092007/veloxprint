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
  it("keeps scheduled deletion private", () => {
    vi.stubEnv("CRON_SECRET", secret);
    expect(isCronAuthorized(req())).toBe(false);
    expect(isCronAuthorized(req({ authorization: "Bearer " + secret }))).toBe(true);
  });
});
