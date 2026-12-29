import type { Order } from "@/types/print";

export function upiTransactionId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9_-]{5,63}$/.test(id) ? id.toUpperCase() : null;
}

/** One spelling per bank transfer, so spacing, dashes or letter case cannot make a used reference look new. */
export function canonicalTransferReference(value: string): string {
  return value.replace(/^\s*(?:UPI:\s*)+/i, "").replace(/[\s\p{Pd}\p{Cf}]+/gu, "").toUpperCase();
}

// Only a pending order may hold a proof pointer in payment_ref. payment_id
// remains empty until an operator actually records receipt of the money.
export function pendingProof(order: Order): Order["upiProof"] {
  if (order.paymentStatus !== "pending" || !order.paymentRef) return;
  const [tag, version, transactionId, ...extra] = order.paymentRef.split(":");
  if (tag !== "upi-proof-v1" || extra.length || !/^[a-f0-9]{32}$/.test(version)
    || !transactionId || upiTransactionId(transactionId) !== transactionId) return;
  return { version, transactionId };
}

// A late upload or an old poll must never replace a confirmed payment, a
// different pass, or a newer submission. Merge only the proof into live state.
export function mergeProof(id: string, previousVersion: string | undefined, proof: NonNullable<Order["upiProof"]>) {
  return (current: Order | null): Order | null => {
    if (!current || current.id !== id || current.paymentStatus !== "pending" ||
      current.upiProof?.version !== previousVersion) return current;
    return { ...current, upiProof: proof };
  };
}
