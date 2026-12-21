/** Strict domain types for VeloxPrint (single source of truth). */

export type ColorMode = "bw" | "color";
export type Sides = "single" | "double";
export type PaperType = "A4-75" | "A4-100" | "A3" | "glossy";
export type Orientation = "portrait" | "landscape" | "auto";
export type Binding = "loose" | "staple" | "spiral" | "soft" | "lamination";
export type FulfillmentType = "pickup" | "delivery";
export type PaymentStatus = "pending" | "paid";
export type OrderStatus = "queued" | "printing" | "ready" | "collected";

export interface PrintHub {
  id: string;
  name: string;
  address: string;
  is_active: boolean;
  avg_wait_mins: number;
  store_status: "open" | "busy" | "closed";
  /** Optional coordinates for live nearest-hub ranking (null = unknown). */
  latitude?: number | null;
  longitude?: number | null;
}

export interface OrderItem {
  id: string;
  orderId?: string;
  fileName: string;
  /** Storage path inside the private `print-documents` bucket (null once purged). */
  storagePath: string | null;
  detectedPages: number;
  pageRange: string; // "all" or e.g. "1-5, 8, 12-15"
  billablePages: number;
  colorMode: ColorMode;
  sides: Sides;
  paperType: PaperType;
  orientation: Orientation;
  binding: Binding;
  copies: number;
  itemTotal: number;
  isFilePurged: boolean;
}

export interface Order {
  id: string;
  orderNumber: string;
  pickupPin: string;
  customerName: string;
  customerPhone: string;
  hubId: string | null;
  hubName?: string;
  fulfillmentType: FulfillmentType;
  deliveryAddress: string | null;
  totalAmount: number;
  paymentStatus: PaymentStatus;
  paymentRef: string | null;
  upiProof?: { version: string; transactionId: string };
  /** Provider identifiers are never accepted as proof of payment by themselves. */
  razorpayOrderId?: string | null;
  paymentId?: string | null;
  paymentMethod?: "razorpay" | "manual" | null;
  orderStatus: OrderStatus;
  createdAt: string;
  items: OrderItem[];
}

/** Per-file print spec used by the pricing engine. */
export interface ItemSpec {
  colorMode: ColorMode;
  sides: Sides;
  paperType: PaperType;
  binding: Binding;
  copies: number;
  billablePages: number;
}

export interface Rates {
  bwSingle: number;
  bwDouble: number;
  colorSingle: number;
  colorDouble: number;
  a3Multiplier: number;
  glossyPerPage: number;
  bindingSpiral: number;
  bindingSoft: number;
  laminationPerSheet: number;
  deliveryFee: number;
  gstPercent: number;
}

export const STATUS_FLOW: { key: OrderStatus; label: string }[] = [
  { key: "queued", label: "Payment Confirmed" },
  { key: "printing", label: "Printing Now" },
  { key: "ready", label: "Ready for Pickup" },
  { key: "collected", label: "Collected · Files Purged" },
];

