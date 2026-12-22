import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Order } from "@/types/print";

const db = vi.hoisted(() => ({
  attachPaymentOrder: vi.fn(), confirmPayment: vi.fn(), getOrderByPaymentOrder: vi.fn(), getOrderDb: vi.fn(),
}));
const guard = vi.hoisted(() => ({
  isOrderAuthorized: vi.fn(), isOperatorAuthorized: vi.fn(), enforceRateLimit: vi.fn(),
}));
vi.mock("../server/repository", () => db);
vi.mock("../server/guard", () => guard);

import {
  createCheckout, paymentConfigurationProblems, processPaymentWebhook, publicPaymentConfig,
  reconcilePayment, toPaise, validHmac, validateCapturedPayment, verifyCheckout,
  type ProviderOrder, type ProviderPayment,
} from "../server/payments";
import { POST as manualPayment } from "../../app/api/orders/verify-upi/route";
import { POST as verifyPaymentRoute } from "../../app/api/payments/verify/route";
import { POST as reconcilePaymentRoute } from "../../app/api/payments/reconcile/route";
import { POST as webhookRoute } from "../../app/api/payments/webhook/route";
import { NextRequest } from "next/server";

const secret = "test_only_key_secret_123456789";
const webhookSecret = "test_only_webhook_secret_123456789";
const order: Order = {
  id: "550e8400-e29b-41d4-a716-446655440000", orderNumber: "VLX-12345", pickupPin: "1234",
  customerName: "Test Customer", customerPhone: "9999999999", hubId: "hub-1",
  fulfillmentType: "pickup", deliveryAddress: null, totalAmount: 78.25,
  paymentStatus: "pending", paymentRef: null, orderStatus: "queued", createdAt: "2026-01-01T00:00:00.000Z",
  razorpayOrderId: "order_Test123", paymentId: null, paymentMethod: null,
  items: [{
    id: "item-1", fileName: "sample.pdf", storagePath: "private/path.pdf", detectedPages: 1, pageRange: "all",
    billablePages: 1, colorMode: "bw", sides: "single", paperType: "A4-75", orientation: "auto",
    binding: "loose", copies: 1, itemTotal: 78.25, isFilePurged: false,
  }],
};
const providerOrder: ProviderOrder = {
  id: "order_Test123", amount: 7825, currency: "INR", receipt: order.id,
  status: "paid", amount_paid: 7825, amount_due: 0, notes: { velox_order_id: order.id },
};
const payment: ProviderPayment = {
  id: "pay_Test123", order_id: providerOrder.id, amount: 7825, currency: "INR",
  status: "captured", captured: true, amount_refunded: 0,
};
const paidOrder = { ...order, paymentStatus: "paid" as const, paymentId: payment.id, paymentRef: payment.id, paymentMethod: "razorpay" as const };
const fetchMock = vi.fn<typeof fetch>();

function response(value: unknown, status = 200) { return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } }); }
function request(path: string, body: unknown) {
  return new NextRequest("http://localhost" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}
function capturedProvider(items: unknown[] = [payment], currentPayments: ProviderPayment[] = [payment]) {
  fetchMock.mockImplementation(async input => {
    const url = String(input);
    const current = currentPayments.find(value => url.endsWith("/payments/" + value.id));
    if (current) return response(current);
    if (url.endsWith("/orders/" + providerOrder.id)) return response(providerOrder);
    if (url.endsWith("/orders/" + providerOrder.id + "/payments")) return response({ entity: "collection", count: items.length, items });
    throw new Error("Unexpected provider URL");
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubEnv("PAYMENTS_PROVIDER", "razorpay");
  vi.stubEnv("PAYMENTS_MODE", "test");
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_Test123");
  vi.stubEnv("RAZORPAY_KEY_SECRET", secret);
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", webhookSecret);
  vi.stubEnv("NEXT_PUBLIC_UPI_ID", "");
  vi.stubEnv("NEXT_PUBLIC_UPI_PAYEE_NAME", "");
  vi.stubEnv("NEXT_PUBLIC_UPI_QR_IMAGE", "");
  vi.stubGlobal("fetch", fetchMock);
  db.getOrderDb.mockResolvedValue(order);
  db.getOrderByPaymentOrder.mockResolvedValue(order);
  db.attachPaymentOrder.mockResolvedValue(order);
  db.confirmPayment.mockResolvedValue(paidOrder);
  guard.enforceRateLimit.mockResolvedValue(null);
  guard.isOrderAuthorized.mockResolvedValue(true);
  guard.isOperatorAuthorized.mockReturnValue(false);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("public direct UPI configuration", () => {
  beforeEach(() => {
    vi.stubEnv("PAYMENTS_PROVIDER", "manual");
    vi.stubEnv("NEXT_PUBLIC_UPI_ID", "shreem4495@nyes");
    vi.stubEnv("NEXT_PUBLIC_UPI_PAYEE_NAME", "SHREE M");
    vi.stubEnv("NEXT_PUBLIC_UPI_QR_IMAGE", "/payments/shree-m-upi.png");
  });

  it("returns only public payment instructions and performs no payment operation", () => {
    expect(publicPaymentConfig()).toEqual({
      provider: "manual", onlineAvailable: false, testMode: true, counterAvailable: true,
      upiId: "shreem4495@nyes", upiPayeeName: "SHREE M", upiQrImage: "/payments/shree-m-upi.png",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.confirmPayment).not.toHaveBeenCalled();
    expect(db.attachPaymentOrder).not.toHaveBeenCalled();
  });

  it.each(["", "yourshop@upi", "veloxprint@upi", "missing-at-sign"])(
    "hides all direct instructions for an absent or unusable recipient: %s", value => {
      vi.stubEnv("NEXT_PUBLIC_UPI_ID", value);
      expect(publicPaymentConfig()).toMatchObject({ upiId: null, upiPayeeName: null, upiQrImage: null });
    },
  );

  it("keeps Razorpay checkout available without mixing in direct UPI instructions", () => {
    vi.stubEnv("PAYMENTS_PROVIDER", "razorpay");
    expect(publicPaymentConfig()).toMatchObject({
      provider: "razorpay", onlineAvailable: true, upiId: null, upiPayeeName: null, upiQrImage: null,
    });
  });

  it("supports a configured recipient without a supplied QR image", () => {
    vi.stubEnv("NEXT_PUBLIC_UPI_ID", "qa@upi");
    vi.stubEnv("NEXT_PUBLIC_UPI_PAYEE_NAME", "");
    vi.stubEnv("NEXT_PUBLIC_UPI_QR_IMAGE", "");
    expect(publicPaymentConfig()).toMatchObject({ upiId: "qa@upi", upiPayeeName: "VeloxPrint", upiQrImage: null });
  });

  it.each([
    "https://example.com/qr.png", "//example.com/qr.png", "/payments/../qr.png",
    "/payments/qr.svg", "/payments/qr.png?recipient=other", "data:image/png;base64,AA==",
  ])("rejects an external or unsupported image path: %s", path => {
    vi.stubEnv("NEXT_PUBLIC_UPI_QR_IMAGE", path);
    expect(publicPaymentConfig()).toMatchObject({ upiId: "shreem4495@nyes", upiQrImage: null });
  });

  it.each([
    ["NEXT_PUBLIC_UPI_ID", "other@upi"],
    ["NEXT_PUBLIC_UPI_PAYEE_NAME", "Other Counter"],
  ])("does not show the supplied QR under changed recipient details: %s", (name, value) => {
    vi.stubEnv(name, value);
    expect(publicPaymentConfig().upiQrImage).toBeNull();
  });

  it("trims configured public details", () => {
    vi.stubEnv("NEXT_PUBLIC_UPI_ID", " shreem4495@nyes ");
    vi.stubEnv("NEXT_PUBLIC_UPI_PAYEE_NAME", " SHREE M ");
    vi.stubEnv("NEXT_PUBLIC_UPI_QR_IMAGE", " /payments/shree-m-upi.png ");
    expect(publicPaymentConfig()).toMatchObject({
      upiId: "shreem4495@nyes", upiPayeeName: "SHREE M", upiQrImage: "/payments/shree-m-upi.png",
    });
  });
});

describe("payment validation", () => {
  it("verifies exact raw-body signatures and refuses missing or malformed signatures", () => {
    const raw = '{"amount":7825}';
    const signature = createHmac("sha256", secret).update(raw).digest("hex");
    expect(validHmac(raw, signature, secret)).toBe(true);
    expect(validHmac('{"amount":1}', signature, secret)).toBe(false);
    expect(validHmac(raw, null, secret)).toBe(false);
    expect(validHmac(raw, "abc", secret)).toBe(false);
    expect(validHmac(raw, "g".repeat(64), secret)).toBe(false);
  });
  it("converts rupees to integer paise and rejects invalid or fractional subunits", () => {
    expect(toPaise(78.25)).toBe(7825);
    for (const total of [NaN, Infinity, -1, 0, 0.5, 10.001]) expect(() => toPaise(total)).toThrow();
  });
  it("requires a captured payment and fully paid provider order", () => {
    expect(validateCapturedPayment(order, providerOrder, payment)).toBe(true);
    expect(validateCapturedPayment(order, { ...providerOrder, status: "attempted", amount_paid: 0, amount_due: 7825 }, { ...payment, status: "authorized", captured: false })).toBe(false);
    expect(validateCapturedPayment(order, { ...providerOrder, amount_paid: 100, amount_due: 7725 }, payment)).toBe(false);
  });
  it.each([
    { amount: 100 },
    { currency: "USD" },
    { order_id: "order_Other123" },
    { amount_refunded: 10 },
    { status: "refunded" },
  ])("rejects an unrelated, insufficient, or refunded payment: %j", patch => {
    expect(() => validateCapturedPayment(order, providerOrder, { ...payment, ...patch })).toThrow();
  });
  it("binds the payment to the stored order ID, receipt, and server notes", () => {
    expect(() => validateCapturedPayment({ ...order, razorpayOrderId: "order_Other" }, providerOrder, payment)).toThrow();
    expect(() => validateCapturedPayment(order, { ...providerOrder, receipt: "another-order" }, payment)).toThrow();
    expect(() => validateCapturedPayment(order, { ...providerOrder, notes: { velox_order_id: "another-order" } }, payment)).toThrow();
  });
  it("never exposes a placeholder VPA or enables live mode with test credentials", () => {
    vi.stubEnv("PAYMENTS_PROVIDER", "manual"); vi.stubEnv("NEXT_PUBLIC_UPI_ID", "veloxprint@upi");
    expect(publicPaymentConfig()).toMatchObject({ onlineAvailable: false, upiId: null, counterAvailable: true });
    vi.stubEnv("PAYMENTS_PROVIDER", "razorpay"); vi.stubEnv("PAYMENTS_MODE", "live");
    expect(paymentConfigurationProblems()).toContain("Razorpay key mode must match PAYMENTS_MODE.");
    expect(publicPaymentConfig().onlineAvailable).toBe(false);
  });
});

describe("checkout and callback recovery", () => {
  const unpaidProviderOrder = { ...providerOrder, status: "created", amount_paid: 0, amount_due: 7825 };
  it("creates the checkout amount from the stored order and binds it before responding", async () => {
    fetchMock.mockResolvedValueOnce(response({ items: [] })).mockResolvedValueOnce(response(unpaidProviderOrder));
    const result = await createCheckout({ ...order, razorpayOrderId: null });
    const [, options] = fetchMock.mock.calls[1];
    expect(JSON.parse(String(options?.body))).toMatchObject({ amount: 7825, currency: "INR", receipt: order.id, partial_payment: false, notes: { velox_order_id: order.id } });
    expect(db.attachPaymentOrder).toHaveBeenCalledWith(order.id, providerOrder.id);
    expect(result).toMatchObject({ amount: 7825, providerOrderId: providerOrder.id, testMode: true });
  });
  it("recovers an existing provider order after an ambiguous create timeout", async () => {
    fetchMock.mockResolvedValueOnce(response({ items: [] })).mockRejectedValueOnce(new Error("timeout"))
      .mockResolvedValueOnce(response({ items: [unpaidProviderOrder] }));
    const result = await createCheckout({ ...order, razorpayOrderId: null });
    expect(result.providerOrderId).toBe(providerOrder.id);
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
  });
  it("reuses a saved provider order without creating another payment", async () => {
    fetchMock.mockResolvedValue(response(unpaidProviderOrder));
    await createCheckout(order);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("GET");
    expect(db.attachPaymentOrder).not.toHaveBeenCalled();
  });
  it("does not take payment for an order with a missing or purged document", async () => {
    await expect(createCheckout({ ...order, items: [{ ...order.items[0], storagePath: null }] })).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("refuses forged checkout signatures before calling the provider or storage", async () => {
    await expect(verifyCheckout(order, { razorpay_order_id: providerOrder.id, razorpay_payment_id: payment.id, razorpay_signature: "0".repeat(64) })).rejects.toMatchObject({ status: 403 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("verifies capture server-to-server before confirming a correctly signed checkout", async () => {
    capturedProvider();
    const signature = createHmac("sha256", secret).update(providerOrder.id + "|" + payment.id).digest("hex");
    const result = await verifyCheckout(order, { razorpay_order_id: providerOrder.id, razorpay_payment_id: payment.id, razorpay_signature: signature });
    expect(result.paymentStatus).toBe("paid");
    expect(db.confirmPayment).toHaveBeenCalledWith(order.id, { providerOrderId: providerOrder.id, paymentId: payment.id, method: "razorpay", eventId: undefined });
  });
  it("recovers a missed client callback from captured provider payments", async () => {
    capturedProvider();
    expect((await reconcilePayment(order)).paymentStatus).toBe("paid");
    expect(db.confirmPayment).toHaveBeenCalledTimes(1);
  });
  it("does not mark an authorization paid", async () => {
    fetchMock.mockImplementation(async input => response(String(input).includes("/payments/")
      ? { ...payment, status: "authorized", captured: false }
      : { ...providerOrder, status: "attempted", amount_paid: 0, amount_due: 7825 }));
    const signature = createHmac("sha256", secret).update(providerOrder.id + "|" + payment.id).digest("hex");
    expect((await verifyCheckout(order, { razorpay_order_id: providerOrder.id, razorpay_payment_id: payment.id, razorpay_signature: signature })).paymentStatus).toBe("pending");
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
});

describe("reconciliation of all payment attempts", () => {
  const anotherCapture = { ...payment, id: "pay_Another123" };
  const fullyRefunded = { ...payment, id: "pay_Refunded123", status: "refunded", amount_refunded: payment.amount };
  const partialRefund = { ...payment, id: "pay_Partial123", amount_refunded: 100 };

  it.each([false, true])("rejects multiple distinct captures regardless of list order (reverse: %s)", async reverse => {
    capturedProvider(reverse ? [anotherCapture, payment] : [payment, anotherCapture]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("review by the shop") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [fullyRefunded, payment],
    [payment, fullyRefunded],
    [{ ...fullyRefunded, captured: false }, payment],
    [{ ...fullyRefunded, status: "captured" }, payment],
  ])("finds the unique valid capture despite a fully refunded attempt: %j", async (first, second) => {
    capturedProvider([first, second]);
    expect((await reconcilePayment(order)).paymentId).toBe(payment.id);
    expect(db.confirmPayment).toHaveBeenCalledExactlyOnceWith(order.id, {
      providerOrderId: providerOrder.id, paymentId: payment.id, method: "razorpay", eventId: undefined,
    });
  });

  it.each([false, true])("requires shop review for retained funds on a partly refunded capture (reverse: %s)", async reverse => {
    capturedProvider(reverse ? [payment, partialRefund] : [partialRefund, payment]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("before paying again") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("reports a refund when no acceptable capture remains", async () => {
    capturedProvider([fullyRefunded]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("refunded") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it.each([
    { id: "invalid" }, { amount: 0 }, { amount: 7825.5 }, { amount_refunded: -1 },
    { amount_refunded: 7826 }, { amount_refunded: "0" }, { status: "unknown" },
  ])("validates malformed records even after an otherwise acceptable capture: %j", async patch => {
    capturedProvider([payment, { ...anotherCapture, ...patch }]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 502 });
    expect(db.confirmPayment).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    { amount: 100 }, { currency: "USD" }, { order_id: "order_Other123" },
    { captured: false }, { status: "authorized", captured: true },
    { status: "refunded", amount_refunded: 0 },
  ])("does not ignore conflicting records after a valid capture: %j", async patch => {
    capturedProvider([payment, { ...anotherCapture, ...patch }]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("review by the shop") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("keeps created, authorized and failed attempts pending", async () => {
    capturedProvider(["created", "authorized", "failed"].map((status, index) => ({
      ...payment, id: `pay_Pending${index}`, status, captured: false,
    })));
    expect((await reconcilePayment(order)).paymentStatus).toBe("pending");
    expect(db.confirmPayment).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps an order with no payment attempts pending", async () => {
    capturedProvider([]);
    expect((await reconcilePayment(order)).paymentStatus).toBe("pending");
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("deduplicates the same payment and remains idempotent after confirmation", async () => {
    const printingOrder = { ...paidOrder, orderStatus: "printing" as const };
    db.confirmPayment.mockResolvedValue(printingOrder);
    capturedProvider([payment, { ...payment }]);
    const result = await reconcilePayment(order);
    const requests = fetchMock.mock.calls.length;
    expect(result.orderStatus).toBe("printing");
    expect(await reconcilePayment(result)).toEqual(result);
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    expect(db.confirmPayment).toHaveBeenCalledTimes(1);
  });

  it("passes the same confirmation identity on retries with a stale pending order", async () => {
    capturedProvider();
    await reconcilePayment(order);
    await reconcilePayment(order);
    expect(db.confirmPayment.mock.calls).toHaveLength(2);
    expect(db.confirmPayment.mock.calls[1]).toEqual(db.confirmPayment.mock.calls[0]);
  });

  it.each([false, true])("rejects contradictory snapshots of one payment (reverse: %s)", async reverse => {
    const refundedSnapshot = { ...fullyRefunded, id: payment.id };
    capturedProvider(reverse ? [refundedSnapshot, payment] : [payment, refundedSnapshot]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("review by the shop") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("rejects an incomplete collection instead of selecting its first capture", async () => {
    fetchMock.mockResolvedValue(response({ count: 2, items: [payment] }));
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 502 });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("re-fetches the selected payment and rejects a refund newer than the collection", async () => {
    capturedProvider([payment], [{ ...payment, amount_refunded: 100 }]);
    await expect(reconcilePayment(order)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith("/payments/" + payment.id))).toBe(true);
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("requires a fully paid provider order even after choosing a captured payment", async () => {
    fetchMock.mockImplementation(async input => {
      if (String(input).endsWith("/orders/" + providerOrder.id)) return response({ ...providerOrder, amount_paid: 100, amount_due: 7725 });
      if (String(input).endsWith("/payments/" + payment.id)) return response(payment);
      return response({ items: [payment] });
    });
    expect((await reconcilePayment(order)).paymentStatus).toBe("pending");
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });

  it("exposes a conflict to the authorized customer without changing payment", async () => {
    capturedProvider([payment, anotherCapture]);
    const result = await reconcilePaymentRoute(request("/api/payments/reconcile", { orderId: order.id }));
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: expect.stringContaining("review by the shop") });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
});

describe("signed webhook delivery", () => {
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
  const signature = createHmac("sha256", webhookSecret).update(raw).digest("hex");
  it("passes a stable event ID to atomic storage confirmation on repeated delivery", async () => {
    capturedProvider();
    await processPaymentWebhook(raw, signature, "event_123");
    await processPaymentWebhook(raw, signature, "event_123");
    expect(db.confirmPayment).toHaveBeenNthCalledWith(1, order.id, { providerOrderId: providerOrder.id, paymentId: payment.id, method: "razorpay", eventId: "event_123" });
    expect(db.confirmPayment.mock.calls[1]).toEqual(db.confirmPayment.mock.calls[0]);
  });
  it("rejects altered raw payloads before database or provider access", async () => {
    await expect(processPaymentWebhook(raw + " ", signature, "event_123")).rejects.toMatchObject({ status: 401 });
    expect(db.getOrderByPaymentOrder).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("asks for retry if a webhook races the provider-order binding", async () => {
    db.getOrderByPaymentOrder.mockResolvedValue(null);
    await expect(processPaymentWebhook(raw, signature, "event_123")).rejects.toMatchObject({ status: 503 });
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("keeps a signed mismatch visible rather than acknowledging an unrecorded review", async () => {
    capturedProvider([payment], [{ ...payment, amount: 100 }]);
    const req = new NextRequest("http://localhost/api/payments/webhook", {
      method: "POST", headers: { "x-razorpay-signature": signature }, body: raw,
    });
    const result = await webhookRoute(req);
    expect(result.status).toBe(409);
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("does not acknowledge a signed event when provider verification is unavailable", async () => {
    fetchMock.mockRejectedValue(new Error("temporary provider outage"));
    const req = new NextRequest("http://localhost/api/payments/webhook", {
      method: "POST", headers: { "x-razorpay-signature": signature }, body: raw,
    });
    expect((await webhookRoute(req)).status).toBe(503);
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("does not acknowledge a signed event before its confirmation is persisted", async () => {
    capturedProvider();
    db.confirmPayment.mockRejectedValue(new Error("temporary database outage"));
    const req = new NextRequest("http://localhost/api/payments/webhook", {
      method: "POST", headers: { "x-razorpay-signature": signature }, body: raw,
    });
    const result = await webhookRoute(req);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: expect.not.stringContaining("database outage") });
  });
});

describe("payment endpoint authorization", () => {
  it("rejects browser payment confirmation even for an already-paid order", async () => {
    db.getOrderDb.mockResolvedValue(paidOrder);
    const result = await manualPayment(request("/api/orders/verify-upi", { orderId: order.id }));
    expect(result.status).toBe(401);
    expect(guard.enforceRateLimit).not.toHaveBeenCalled();
    expect(db.getOrderDb).not.toHaveBeenCalled();
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("applies the manual-payment budget to authenticated operator requests", async () => {
    guard.isOperatorAuthorized.mockReturnValue(true);
    guard.enforceRateLimit.mockResolvedValue(new Response(null, { status: 429 }));
    const result = await manualPayment(request("/api/orders/verify-upi", { orderId: order.id }));
    expect(result.status).toBe(429);
    expect(guard.enforceRateLimit).toHaveBeenCalledTimes(1);
    expect(db.getOrderDb).not.toHaveBeenCalled();
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
  it("requires a customer capability before verifying a checkout response", async () => {
    guard.isOrderAuthorized.mockResolvedValue(false);
    const result = await verifyPaymentRoute(request("/api/payments/verify", { orderId: order.id }));
    expect(result.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("hides pickup PIN and storage paths from manual operator confirmation", async () => {
    guard.isOperatorAuthorized.mockReturnValue(true);
    const result = await manualPayment(request("/api/orders/verify-upi", { orderId: order.id }));
    const value = await result.json();
    expect(result.status).toBe(200);
    expect(value.pickupPin).toBe("");
    expect(value.items[0].storagePath).toBeNull();
    expect(db.confirmPayment).toHaveBeenCalledWith(order.id, expect.objectContaining({ method: "manual" }));
  });
  it("uses separate stable cash references for different orders", async () => {
    guard.isOperatorAuthorized.mockReturnValue(true);
    await manualPayment(request("/api/orders/verify-upi", { orderId: order.id, paymentRef: "CASH-COUNTER" }));
    db.getOrderDb.mockResolvedValue({ ...order, id: "second-order" });
    await manualPayment(request("/api/orders/verify-upi", { orderId: "second-order", paymentRef: "CASH-COUNTER" }));
    const first = db.confirmPayment.mock.calls[0][1].paymentId;
    const second = db.confirmPayment.mock.calls[1][1].paymentId;
    expect(first).not.toBe(second);
    expect(first).toBe("manual:" + order.id + ":CASH-COUNTER");
  });
  it("does not reveal private storage paths on customer reconciliation", async () => {
    db.getOrderDb.mockResolvedValue(paidOrder);
    const result = await reconcilePaymentRoute(request("/api/payments/reconcile", { orderId: order.id }));
    const value = await result.json();
    expect(result.status).toBe(200);
    expect(value.pickupPin).toBe(order.pickupPin);
    expect(value.items[0].storagePath).toBeNull();
  });
  it("returns a client error for malformed JSON", async () => {
    guard.isOperatorAuthorized.mockReturnValue(true);
    const req = new NextRequest("http://localhost/api/orders/verify-upi", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
    expect((await manualPayment(req)).status).toBe(400);
    expect(db.confirmPayment).not.toHaveBeenCalled();
  });
});


describe("manual UPI review consistency", () => {
  it("keeps existing bank reference formats and prevents a second transfer on a gateway checkout", async () => {
    guard.isOperatorAuthorized.mockReturnValue(true);
    const submit = () => manualPayment(request("/api/orders/verify-upi", { orderId: order.id, paymentRef: "UPI:A.7" }));
    expect((await submit()).status).toBe(409);
    expect(db.confirmPayment).not.toHaveBeenCalled();
    db.getOrderDb.mockResolvedValue({ ...order, razorpayOrderId: null });
    expect((await submit()).status).toBe(200);
    expect(db.confirmPayment).toHaveBeenCalledWith(order.id, expect.objectContaining({ paymentId: "UPI:A.7" }));
  });

  it("does not roll back a newer payment or proof when an older upload finishes", async () => {
    const { mergeProof } = await import("../upi-proof");
    const proof = { version: "1", transactionId: "001234567891" };
    const apply = mergeProof(order.id, undefined, proof);
    expect(apply(paidOrder)).toBe(paidOrder);
    expect(apply(null)).toBeNull();
    const newer = { ...order, upiProof: { ...proof, version: "2" } };
    expect(apply(newer)).toBe(newer);
    const fresh = { ...order, customerName: "Latest name" };
    expect(apply(fresh)).toEqual({ ...fresh, upiProof: proof });
  });
});
