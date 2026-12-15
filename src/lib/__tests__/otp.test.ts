import { describe, expect, it } from "vitest";
import { judgeOtp, nextLock, OTP_LOCK_MINUTES, OTP_MAX_ATTEMPTS } from "../otp";

const base = {
  code: "4829", expected: "4829", attempts: 0, lockedUntil: null,
  orderStatus: "ready", paymentStatus: "paid",
};

describe("judgeOtp", () => {
  it("accepts the correct code on a ready, paid order", () => {
    expect(judgeOtp(base)).toEqual({ ok: true });
  });

  it("rejects wrong codes and counts attempts down", () => {
    const v = judgeOtp({ ...base, code: "0000", attempts: 0 });
    expect(v.ok).toBe(false);
    if (!v.ok) { expect(v.reason).toBe("wrong_code"); expect(v.attemptsLeft).toBe(OTP_MAX_ATTEMPTS - 1); }
  });

  it("locks after the last attempt", () => {
    const v = judgeOtp({ ...base, code: "0000", attempts: OTP_MAX_ATTEMPTS - 1 });
    if (!v.ok) expect(v.attemptsLeft).toBe(0);
    expect(nextLock(OTP_MAX_ATTEMPTS)).not.toBeNull();
    expect(nextLock(1)).toBeNull();
  });

  it("blocks while locked, even with the right code", () => {
    const future = new Date(Date.now() + 5 * 60_000).toISOString();
    const v = judgeOtp({ ...base, lockedUntil: future });
    if (!v.ok) expect(v.reason).toBe("locked");
  });

  it("requires paid + ready before handover", () => {
    const unpaid = judgeOtp({ ...base, paymentStatus: "pending" });
    if (!unpaid.ok) expect(unpaid.reason).toBe("unpaid");
    const notReady = judgeOtp({ ...base, orderStatus: "printing" });
    if (!notReady.ok) expect(notReady.reason).toBe("not_ready");
  });

  it("reports the remaining budget without consuming attempts for unpaid or unready orders", () => {
    for (const attempts of [0, 1, OTP_MAX_ATTEMPTS]) {
      expect(judgeOtp({ ...base, attempts, paymentStatus: "pending" })).toMatchObject({
        ok: false, reason: "unpaid", attemptsLeft: OTP_MAX_ATTEMPTS - attempts,
      });
      expect(judgeOtp({ ...base, attempts, orderStatus: "printing" })).toMatchObject({
        ok: false, reason: "not_ready", attemptsLeft: OTP_MAX_ATTEMPTS - attempts,
      });
    }
  });

  it("reports collected orders as done", () => {
    const v = judgeOtp({ ...base, orderStatus: "collected" });
    if (!v.ok) expect(v.reason).toBe("already_collected");
  });

  it("lock is about 15 minutes", () => {
    const t = new Date(nextLock(OTP_MAX_ATTEMPTS)!).getTime() - Date.now();
    expect(t).toBeGreaterThan((OTP_LOCK_MINUTES - 1) * 60_000);
    expect(t).toBeLessThanOrEqual(OTP_LOCK_MINUTES * 60_000);
  });
});

