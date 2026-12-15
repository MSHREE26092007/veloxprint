"use client";
import type { Order } from "@/types/print";
import type { CheckoutDetails, CheckoutResponse, PaymentConfig } from "@/types/payments";
import { orderAccessHeaders } from "@/lib/api";

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? "Payment service is unavailable. Please try again.");
  return body as T;
}

export function fetchPaymentConfig(): Promise<PaymentConfig> {
  return fetch("/api/payments/config", { cache: "no-store", signal: AbortSignal.timeout(15000) }).then(json<PaymentConfig>);
}

async function paymentPost<T>(path: string, order: Order, extra: object = {}): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...orderAccessHeaders(order.id) },
    body: JSON.stringify({ orderId: order.id, ...extra }),
    signal: AbortSignal.timeout(60000),
  });
  return json<T>(response);
}

export const checkPayment = (order: Order) => paymentPost<Order>("/api/payments/reconcile", order);

interface CheckoutInstance {
  open(): void;
  close(): void;
  on(event: "payment.failed", handler: (result: { error?: { description?: string } }) => void): void;
}
interface CheckoutOptions {
  key: string; order_id: string; amount: number; currency: string;
  name: string; description: string;
  prefill: { name: string; contact: string };
  theme: { color: string };
  handler(result: CheckoutResponse): void;
  modal: { ondismiss(): void };
}
declare global {
  interface Window { Razorpay?: new (options: CheckoutOptions) => CheckoutInstance }
}

let loadingCheckout: Promise<void> | null = null;

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  if (loadingCheckout) return loadingCheckout;
  loadingCheckout = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    const timer = window.setTimeout(failed, 15000);
    function failed() {
      window.clearTimeout(timer);
      script.remove();
      loadingCheckout = null;
      reject(new Error("Secure checkout could not load. Check your connection or pay at the counter."));
    }
    script.onerror = failed;
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.Razorpay) resolve(); else failed();
    };
    document.head.appendChild(script);
  });
  return loadingCheckout;
}

/** Success is returned only after server verification; a Checkout callback alone is not proof. */
export async function launchCheckout(order: Order): Promise<Order> {
  const [details] = await Promise.all([
    paymentPost<CheckoutDetails>("/api/payments/create", order),
    loadCheckout(),
  ]);
  const Checkout = window.Razorpay;
  if (!Checkout) throw new Error("Secure checkout could not load. Please try again.");
  return new Promise<Order>((resolve, reject) => {
    let verifying = false;
    let settled = false;
    const checkout = new Checkout({
      key: details.key, order_id: details.providerOrderId, amount: details.amount,
      currency: details.currency, name: details.name, description: details.description,
      prefill: { name: details.customerName, contact: details.customerPhone },
      theme: { color: "#4F46E5" },
      handler(result) {
        if (settled || verifying) return;
        verifying = true;
        paymentPost<Order>("/api/payments/verify", order, result).then(
          updated => { settled = true; resolve(updated); },
          error => { settled = true; reject(error); },
        );
      },
      modal: {
        ondismiss() {
          if (verifying || settled) return;
          settled = true;
          reject(new Error("Payment window closed. Your order is saved, and you can pay later."));
        },
      },
    });
    checkout.on("payment.failed", result => {
      if (settled || verifying) return;
      settled = true;
      checkout.close();
      reject(new Error(result.error?.description || "The payment did not complete. Check its status before retrying."));
    });
    checkout.open();
  });
}

