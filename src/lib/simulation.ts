export const stages = ["pending", "review", "paid", "printing", "ready", "collected"] as const;
export type Stage = typeof stages[number];
export type TestTicket = {
  orderNumber: string;
  summary: string;
  total: number;
  fulfillment: "pickup" | "delivery";
  stage: Stage;
  transactionId?: string;
  imageHash?: string;
};
export type SignedTicket = { ticket: TestTicket; signature: string };
export type TestReceipt = SignedTicket & { pickupPin: string };

export function stageLabel(stage: Stage, delivery: boolean) {
  return {
    pending: "Awaiting test proof", review: "Proof under review", paid: "Payment verified (test)",
    printing: "Printing", ready: delivery ? "Out for delivery" : "Ready for pickup",
    collected: delivery ? "Delivered" : "Collected",
  }[stage];
}
