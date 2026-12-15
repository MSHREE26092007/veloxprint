/** Delivery/pickup OTP policy — pure, shared by server routes and tests. */

export const OTP_LENGTH = 4;
export const OTP_MAX_ATTEMPTS = 3;
export const OTP_LOCK_MINUTES = 15;

export type OtpVerdict =
  | { ok: true }
  | { ok: false; reason: "wrong_code" | "locked" | "already_collected" | "not_ready" | "unpaid"; attemptsLeft: number; message: string };

/**
 * Decide an OTP check. `lockedUntil` is an ISO timestamp or null.
 * Order matters: collected beats locked beats unpaid beats not-ready.
 */
export function judgeOtp(input: {
  code: string;
  expected: string;
  attempts: number;
  lockedUntil: string | null;
  orderStatus: string;
  paymentStatus: string;
  now?: Date;
}): OtpVerdict {
  const now = input.now ?? new Date();

  if (input.orderStatus === "collected") {
    return { ok: false, reason: "already_collected", attemptsLeft: 0, message: "This order was already collected. If you still need help, message the shop." };
  }

  if (input.lockedUntil) {
    const until = new Date(input.lockedUntil).getTime();
    if (!Number.isNaN(until) && until > now.getTime()) {
      const mins = Math.max(1, Math.ceil((until - now.getTime()) / 60_000));
      return { ok: false, reason: "locked", attemptsLeft: 0, message: `Too many wrong codes. Locked for ${mins} more minute${mins === 1 ? "" : "s"} — the customer can re-check their pickup pass.` };
    }
  }

  if (input.paymentStatus !== "paid") {
    return { ok: false, reason: "unpaid", attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - input.attempts), message: "This order isn't paid yet. Complete the UPI payment first, then hand over with the code." };
  }

  if (input.orderStatus !== "ready") {
    return { ok: false, reason: "not_ready", attemptsLeft: Math.max(0, OTP_MAX_ATTEMPTS - input.attempts), message: "This order is still being prepared. The code works once the shop marks it Ready." };
  }

  const ok = /^\d{4}$/.test(input.code) && input.code === input.expected;
  if (ok) return { ok: true };

  const left = Math.max(0, OTP_MAX_ATTEMPTS - (input.attempts + 1));
  return {
    ok: false, reason: "wrong_code", attemptsLeft: left,
    message: left > 0
      ? `That code doesn't match this order. ${left} attempt${left === 1 ? "" : "s"} left.`
      : `That code doesn't match. No attempts left — locked for ${OTP_LOCK_MINUTES} minutes.`,
  };
}

/** Next lock timestamp after a failed attempt that exhausted the budget. */
export function nextLock(attemptsAfter: number, now = new Date()): string | null {
  return attemptsAfter >= OTP_MAX_ATTEMPTS
    ? new Date(now.getTime() + OTP_LOCK_MINUTES * 60_000).toISOString()
    : null;
}

