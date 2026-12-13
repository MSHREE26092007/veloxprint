import OrderClient from "./OrderClient";

export const instant = false; // per-request customer state

export default function OrderPage({ params }: { params: Promise<{ orderNumber: string }> }) {
  return <OrderClient params={params} />;
}
