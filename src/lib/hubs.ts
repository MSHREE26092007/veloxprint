import type { PrintHub } from "@/types/print";

const examples = new Set(["Campus Gate Hub", "Central Library Kiosk", "Market Square Express"]);

export function isSampleHub(hub: Pick<PrintHub, "name">) {
  return examples.has(hub.name.trim());
}

export function acceptsOrders(hub: PrintHub) {
  return hub.is_active && (hub.store_status === "open" || hub.store_status === "busy");
}

export function allowsPrivateTest(hub: { name: string; is_active: boolean | number; store_status: string }) {
  return (hub.is_active === false || hub.is_active === 0) && hub.store_status === "closed" && !isSampleHub(hub);
}

export function preferredHub(hubs: PrintHub[], savedId: string | null) {
  return hubs.find(h => h.id === savedId && acceptsOrders(h))
    ?? hubs.find(h => h.is_active && h.store_status === "open")
    ?? hubs.find(acceptsOrders);
}
