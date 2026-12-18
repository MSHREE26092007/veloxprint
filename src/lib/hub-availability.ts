import type { PrintHub } from "@/types/print";

const sampleNames = new Set(["campus gate hub", "central library kiosk", "market square express"]);
const sampleAddresses = new Set(["main campus gate, college road", "central library, ground floor", "shop 12, market square"]);

export function isDemoHub(hub: Pick<PrintHub, "name" | "address">) {
  return sampleNames.has(hub.name.trim().toLowerCase()) || sampleAddresses.has(hub.address.trim().toLowerCase());
}

export function acceptsOrders(hub: Pick<PrintHub, "is_active" | "store_status">) {
  return hub.is_active && (hub.store_status === "open" || hub.store_status === "busy");
}

export function isHubStatus(value: unknown): value is PrintHub["store_status"] {
  return value === "open" || value === "busy" || value === "closed";
}
