export interface PaymentConfig {
  provider: "manual" | "razorpay";
  onlineAvailable: boolean;
  testMode: boolean;
  upiId: string | null;
  upiPayeeName: string | null;
  upiQrImage: string | null;
  counterAvailable: boolean;
}

export interface CheckoutDetails {
  key: string;
  providerOrderId: string;
  amount: number;
  currency: "INR";
  name: string;
  description: string;
  customerName: string;
  customerPhone: string;
  testMode: boolean;
}

export interface CheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
