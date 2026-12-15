import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Order } from "@/types/print";
import type { CheckoutDetails, CheckoutResponse, PaymentConfig } from "@/types/payments";
import { attachPaymentOrder, confirmPayment, getOrderByPaymentOrder, getOrderDb } from "./repository";

const API = "https://api.razorpay.com/v1";
const ORDER_ID = /^order_[A-Za-z0-9]+$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]+$/;

export class PaymentError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = "PaymentError";
  }
}

function env(name: string) { return process.env[name]?.trim() ?? ""; }
function provider() { return env("PAYMENTS_PROVIDER") || "manual"; }

/** Configuration only: readiness also requires testing the live provider account. */
export function paymentConfigurationProblems(): string[] {
  const problems: string[] = [];
  if (!["manual", "razorpay"].includes(provider())) return ["PAYMENTS_PROVIDER must be manual or razorpay."];
  if (provider() !== "razorpay") return problems;
  const mode = env("PAYMENTS_MODE");
  if (!["live", "test"].includes(mode)) problems.push("Set PAYMENTS_MODE to live or test for Razorpay.");
  const key = env("RAZORPAY_KEY_ID");
  if (!/^rzp_(live|test)_[A-Za-z0-9]+$/.test(key)) problems.push("Set a valid RAZORPAY_KEY_ID.");
  else if (mode && !key.startsWith(`rzp_${mode}_`)) problems.push("Razorpay key mode must match PAYMENTS_MODE.");
  if (env("RAZORPAY_KEY_SECRET").length < 12) problems.push("Set RAZORPAY_KEY_SECRET.");
  if (env("RAZORPAY_WEBHOOK_SECRET").length < 16) problems.push("Set RAZORPAY_WEBHOOK_SECRET to at least 16 characters.");
  return problems;
}

export function publicPaymentConfig(): PaymentConfig {
  const vpa = env("NEXT_PUBLIC_UPI_ID");
  const validVpa = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9.-]{1,63}$/.test(vpa)
    && !/YOUR_|yourshop|example|veloxprint@upi/i.test(vpa);
  const directUpi = validVpa && provider() === "manual";
  const configuredName = env("NEXT_PUBLIC_UPI_PAYEE_NAME");
  const payeeName = configuredName && configuredName.length <= 100 && !/[\u0000-\u001f\u007f]/.test(configuredName)
    ? configuredName : "VeloxPrint";
  const configuredQr = env("NEXT_PUBLIC_UPI_QR_IMAGE");
  let qrImage = /^\/payments\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp)$/i.test(configuredQr) ? configuredQr : null;
  // The supplied image has a fixed recipient. A later VPA change must not keep
  // showing its old QR under a different payee; generate a matching QR instead.
  if (qrImage === "/payments/shree-m-upi.png"
    && (vpa.toLowerCase() !== "shreem4495@nyes" || payeeName.toUpperCase() !== "SHREE M")) qrImage = null;
  return {
    provider: provider() === "razorpay" ? "razorpay" : "manual",
    onlineAvailable: provider() === "razorpay" && paymentConfigurationProblems().length === 0,
    testMode: env("PAYMENTS_MODE") === "test",
    // Direct UPI payments require a human to check the merchant's bank statement.
    upiId: directUpi ? vpa : null,
    upiPayeeName: directUpi ? payeeName : null,
    upiQrImage: directUpi ? qrImage : null,
    counterAvailable: true,
  };
}

function credentials() {
  if (!publicPaymentConfig().onlineAvailable) throw new PaymentError("Online payments are unavailable. You can pay at the shop counter.", 503);
  return { key: env("RAZORPAY_KEY_ID"), secret: env("RAZORPAY_KEY_SECRET") };
}

export function toPaise(total: number): number {
  const amount = Math.round(total * 100);
  if (!Number.isFinite(total) || !Number.isSafeInteger(amount) || amount < 100
    || Math.abs(total - amount / 100) > 0.000001) throw new PaymentError("This order cannot be paid online. Please contact the shop.");
  return amount;
}

export function validHmac(message: string, signature: unknown, secret: string): boolean {
  if (!secret || typeof signature !== "string" || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(message).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export interface ProviderOrder {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
  amount_paid: number;
  amount_due: number;
  notes: Record<string, unknown>;
}
export interface ProviderPayment {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: string;
  captured: boolean;
  amount_refunded: number;
}

function parseOrder(value: unknown): ProviderOrder {
  if (!record(value) || typeof value.id !== "string" || !ORDER_ID.test(value.id)
    || typeof value.amount !== "number" || typeof value.currency !== "string"
    || typeof value.receipt !== "string" || typeof value.status !== "string"
    || typeof value.amount_paid !== "number" || typeof value.amount_due !== "number" || !record(value.notes)) {
    throw new PaymentError("Payment provider returned an invalid order. Please try again.", 502);
  }
  return value as unknown as ProviderOrder;
}

function parsePayment(value: unknown): ProviderPayment {
  if (!record(value) || typeof value.id !== "string" || !PAYMENT_ID.test(value.id)
    || typeof value.order_id !== "string" || !ORDER_ID.test(value.order_id)
    || typeof value.amount !== "number" || !Number.isSafeInteger(value.amount) || value.amount < 1
    || typeof value.currency !== "string" || typeof value.status !== "string"
    || !["created", "authorized", "captured", "refunded", "failed"].includes(value.status)
    || typeof value.captured !== "boolean" || typeof value.amount_refunded !== "number"
    || !Number.isSafeInteger(value.amount_refunded) || value.amount_refunded < 0 || value.amount_refunded > value.amount) {
    throw new PaymentError("Payment provider returned an invalid payment. Please try again.", 502);
  }
  return value as unknown as ProviderPayment;
}

async function providerRequest(path: string, body?: Record<string, unknown>): Promise<unknown> {
  const { key, secret } = credentials();
  try {
    const response = await fetch(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new PaymentError("The payment provider is unavailable. Please try again shortly.", 502);
    return await response.json();
  } catch (error) {
    if (error instanceof PaymentError) throw error;
    throw new PaymentError("Could not reach the payment provider. Please check payment status before retrying.", 503);
  }
}

export function validateProviderOrder(order: Order, paymentOrder: ProviderOrder) {
  if (paymentOrder.receipt !== order.id || paymentOrder.notes.velox_order_id !== order.id
    || paymentOrder.amount !== toPaise(order.totalAmount) || paymentOrder.currency !== "INR") {
    throw new PaymentError("The payment does not match this order.", 409);
  }
}

/** Never fulfil an authorization, partial payment, wrong currency, or refunded payment. */
export function validateCapturedPayment(order: Order, paymentOrder: ProviderOrder, payment: ProviderPayment) {
  validateProviderOrder(order, paymentOrder);
  if (order.razorpayOrderId !== paymentOrder.id || payment.order_id !== paymentOrder.id
    || payment.amount !== toPaise(order.totalAmount) || payment.currency !== "INR") {
    throw new PaymentError("The payment does not match this order.", 409);
  }
  if (payment.amount_refunded !== 0 || payment.status === "refunded") throw new PaymentError("This payment was refunded. Please contact the shop.", 409);
  return payment.status === "captured" && payment.captured === true
    && paymentOrder.status === "paid" && paymentOrder.amount_paid === paymentOrder.amount && paymentOrder.amount_due === 0;
}

async function orderByReceipt(order: Order): Promise<ProviderOrder | null> {
  const response = await providerRequest(`/orders?receipt=${encodeURIComponent(order.id)}&count=100`);
  if (!record(response) || !Array.isArray(response.items)) throw new PaymentError("Payment lookup failed. Please try again.", 502);
  const exact = response.items.filter(value => record(value) && value.receipt === order.id);
  if (exact.length > 1) throw new PaymentError("This payment needs review by the shop. Please contact the counter.", 409);
  return exact.length ? parseOrder(exact[0]) : null;
}

/** A stable receipt plus compare-and-set persistence prevents multiple payable sessions. */
export async function createCheckout(order: Order): Promise<CheckoutDetails> {
  const { key } = credentials();
  if (order.paymentStatus === "paid") throw new PaymentError("This order is already paid. Refresh its status.", 409);
  if (order.orderStatus === "collected" || !order.items.length || order.items.some(i => i.isFilePurged || !i.storagePath)) {
    throw new PaymentError("This order can no longer be paid online. Please contact the shop.", 409);
  }
  let paymentOrder: ProviderOrder;
  if (order.razorpayOrderId) {
    if (!ORDER_ID.test(order.razorpayOrderId)) throw new PaymentError("This payment needs review by the shop.", 409);
    paymentOrder = parseOrder(await providerRequest(`/orders/${order.razorpayOrderId}`));
    if (paymentOrder.id !== order.razorpayOrderId) throw new PaymentError("The payment does not match this order.", 409);
  } else {
    const recovered = await orderByReceipt(order);
    if (recovered) paymentOrder = recovered;
    else {
      try {
        paymentOrder = parseOrder(await providerRequest("/orders", {
          amount: toPaise(order.totalAmount), currency: "INR", receipt: order.id, partial_payment: false,
          notes: { velox_order_id: order.id, velox_order_number: order.orderNumber },
        }));
      } catch (error) {
        // A timeout or concurrent request may have already created the order.
        const existing = await orderByReceipt(order);
        if (!existing) throw error;
        paymentOrder = existing;
      }
    }
    validateProviderOrder(order, paymentOrder);
    const bound = await attachPaymentOrder(order.id, paymentOrder.id);
    if (bound.paymentStatus === "paid") throw new PaymentError("This order is already paid. Refresh its status.", 409);
    if (bound.razorpayOrderId !== paymentOrder.id) {
      if (!bound.razorpayOrderId || !ORDER_ID.test(bound.razorpayOrderId)) throw new PaymentError("Unable to save payment. Please try again.", 503);
      paymentOrder = parseOrder(await providerRequest(`/orders/${bound.razorpayOrderId}`));
      if (paymentOrder.id !== bound.razorpayOrderId) throw new PaymentError("The payment does not match this order.", 409);
    }
  }
  validateProviderOrder(order, paymentOrder);
  if (paymentOrder.status === "paid") throw new PaymentError("A payment was received. Use Check payment status to finish confirming it.", 409);
  if (!["created", "attempted"].includes(paymentOrder.status) || paymentOrder.amount_paid !== 0 || paymentOrder.amount_due !== paymentOrder.amount) {
    throw new PaymentError("This payment needs review by the shop. Please contact the counter.", 409);
  }
  return {
    key, providerOrderId: paymentOrder.id, amount: paymentOrder.amount, currency: "INR", name: "VeloxPrint",
    description: `Print order ${order.orderNumber}`, customerName: order.customerName,
    customerPhone: order.customerPhone, testMode: env("PAYMENTS_MODE") === "test",
  };
}

async function confirmCaptured(order: Order, paymentId: string, eventId?: string): Promise<Order> {
  if (!order.razorpayOrderId || !ORDER_ID.test(order.razorpayOrderId) || !PAYMENT_ID.test(paymentId)) throw new PaymentError("Invalid payment reference.");
  const [rawOrder, rawPayment] = await Promise.all([
    providerRequest(`/orders/${order.razorpayOrderId}`), providerRequest(`/payments/${paymentId}`),
  ]);
  const paymentOrder = parseOrder(rawOrder);
  const payment = parsePayment(rawPayment);
  if (payment.id !== paymentId || paymentOrder.id !== order.razorpayOrderId) throw new PaymentError("Invalid payment reference.", 409);
  if (!validateCapturedPayment(order, paymentOrder, payment)) return (await getOrderDb(order.id)) ?? order;
  return confirmPayment(order.id, { providerOrderId: paymentOrder.id, paymentId: payment.id, method: "razorpay", eventId });
}

export async function verifyCheckout(order: Order, result: CheckoutResponse): Promise<Order> {
  const { secret } = credentials();
  if (!order.razorpayOrderId || result.razorpay_order_id !== order.razorpayOrderId
    || !PAYMENT_ID.test(result.razorpay_payment_id)
    || !validHmac(`${order.razorpayOrderId}|${result.razorpay_payment_id}`, result.razorpay_signature, secret)) {
    throw new PaymentError("Payment verification failed. Check payment status or contact the shop.", 403);
  }
  return confirmCaptured(order, result.razorpay_payment_id);
}

function paymentReviewRequired() {
  return new PaymentError("Payment records need review by the shop. Please contact the counter before paying again.", 409);
}

/** Inspect the complete collection before selecting a payment or making any database change. */
function reconciliationPayment(order: Order, values: unknown[]): ProviderPayment | null {
  const payments = values.map(parsePayment);
  const amount = toPaise(order.totalAmount);
  const distinct = new Map<string, ProviderPayment>();
  for (const payment of payments) {
    if (payment.order_id !== order.razorpayOrderId || payment.amount !== amount || payment.currency !== "INR") {
      throw paymentReviewRequired();
    }
    const previous = distinct.get(payment.id);
    // Repeated identical entries describe one payment. Conflicting snapshots cannot be ordered safely.
    if (previous && (previous.status !== payment.status || previous.captured !== payment.captured
      || previous.amount_refunded !== payment.amount_refunded)) throw paymentReviewRequired();
    distinct.set(payment.id, payment);
  }

  const captured: ProviderPayment[] = [];
  let refunded = false;
  for (const payment of distinct.values()) {
    const captureState = payment.status === "captured";
    const refundState = payment.status === "refunded";
    if ((captureState && !payment.captured) || (!captureState && !refundState && payment.captured)
      || (!captureState && !refundState && payment.amount_refunded !== 0)
      || (refundState && payment.amount_refunded !== payment.amount)) throw paymentReviewRequired();

    if (payment.amount_refunded === payment.amount) {
      // A fully refunded duplicate/late attempt must not mask a separate, valid capture.
      refunded = true;
      continue;
    }
    // A partial refund leaves money retained on another payment; do not silently ignore it.
    if (payment.amount_refunded > 0) throw paymentReviewRequired();
    if (captureState) captured.push(payment);
  }
  // This checkout disables partial payments. Multiple retained captures need human reconciliation.
  if (captured.length > 1) throw paymentReviewRequired();
  if (captured.length === 1) return captured[0];
  if (refunded) throw new PaymentError("This payment was refunded. Please contact the shop before paying again.", 409);
  return null;
}

export async function reconcilePayment(order: Order): Promise<Order> {
  if (order.paymentStatus === "paid" || !order.razorpayOrderId) return order;
  if (!ORDER_ID.test(order.razorpayOrderId)) throw new PaymentError("Invalid payment reference.");
  const response = await providerRequest(`/orders/${order.razorpayOrderId}/payments`);
  if (!record(response) || !Array.isArray(response.items)) throw new PaymentError("Payment lookup failed. Please try again.", 502);
  if (response.count !== undefined && (!Number.isSafeInteger(response.count) || response.count !== response.items.length)) {
    throw new PaymentError("Payment lookup returned incomplete records. Please try again.", 502);
  }
  const payment = reconciliationPayment(order, response.items);
  // Re-read the chosen payment and order: capture or refund state may have changed since the list request.
  if (payment) return confirmCaptured(order, payment.id);
  return (await getOrderDb(order.id)) ?? order;
}

export async function processPaymentWebhook(rawBody: string, signature: string | null, eventId: string | null) {
  credentials();
  if (!validHmac(rawBody, signature, env("RAZORPAY_WEBHOOK_SECRET"))) throw new PaymentError("Invalid webhook signature.", 401);
  let event: unknown;
  try { event = JSON.parse(rawBody); } catch { throw new PaymentError("Invalid webhook body."); }
  if (!record(event) || typeof event.event !== "string") throw new PaymentError("Invalid webhook event.");
  if (!["payment.captured", "order.paid"].includes(event.event)) return { received: true, ignored: true };
  if (!record(event.payload) || !record(event.payload.payment) || !record(event.payload.payment.entity)) throw new PaymentError("Missing webhook payment.");
  const payment = parsePayment(event.payload.payment.entity);
  const order = await getOrderByPaymentOrder(payment.order_id);
  // Retry rather than acknowledge a notification racing with order persistence.
  if (!order) throw new PaymentError("Payment order is not available yet. Retry this webhook.", 503);
  const id = eventId && /^[A-Za-z0-9_-]{1,128}$/.test(eventId) ? eventId : createHash("sha256").update(rawBody).digest("hex");
  const updated = await confirmCaptured(order, payment.id, id);
  if (updated.paymentStatus !== "paid") throw new PaymentError("Payment capture is not visible yet. Retry this webhook.", 503);
  return { received: true, ignored: false };
}
