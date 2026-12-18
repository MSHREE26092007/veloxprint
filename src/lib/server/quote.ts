import { ApiError } from "./http";

// The client can veto an unexpected total, never set the amount charged.
export function checkQuote(total: number, expectedTotalPaise?: number) {
  if (!Number.isFinite(total) || total < 0 || total > 9_999_999) {
    throw new ApiError("The order total is outside the supported range. Split this order or contact the shop.");
  }
  if (expectedTotalPaise !== undefined && Math.round(total * 100) !== expectedTotalPaise) {
    throw new ApiError("The bill has changed. Review the latest prices and page counts before placing your order again.", 409);
  }
}
