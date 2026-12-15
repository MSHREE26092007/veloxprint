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
function capturedProvider() {
  fetchMock.mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/payments/" + payment.id)) return response(payment);
    if (url.endsWith("/orders/" + providerOrder.id)) return response(providerOrder);
    if (url.endsWith("/orders/" + providerOrder.id + "/payments")) return response({ items: [payment] });
    throw new Error("Unexpected provider URL");
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("PAYMENTS_PROVIDER", "razorpay");
  vi.stubEnv("PAYMENTS_MODE", "test");
  vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_Test123");
  vi.stubEnv("RAZORPAY_KEY_SECRET", secret);
  vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", webhookSecret);
  vi.stubEnv("NEXT_PUBLIC_UPI_ID", "");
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
});

describe("payment endpoint authorization", () => {
  it("rejects browser payment confirmation even for an already-paid order", async () => {
    db.getOrderDb.mockResolvedValue(paidOrder);
    const result = await manualPayment(request("/api/orders/verify-upi", { orderId: order.id }));
    expect(result.status).toBe(401);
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

