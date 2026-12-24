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

export function shopReadinessProblems(hubs: PrintHub[], production: boolean): string[] {
  const real = production ? hubs.filter(h => !isSampleHub(h)) : hubs;
  const problems: string[] = [];
  if (!real.length) {
    problems.push(hubs.length ? "Only sample shops exist. Save a real shop with its own name and address." : "No shop has been saved in this database. Add a shop in Rates & Shops.");
  } else if (!real.some(h => h.is_active)) {
    const open = real.filter(h => h.store_status === "open" || h.store_status === "busy");
    if (open.length) {
      problems.push("An open or busy shop is inactive and hidden. Choose Open for live orders on the correct shop.");
    } else if (real.every(h => /\b(?:demo|sample|test|temporary|placeholder|private|sandbox|qa)\b/i.test(h.name + " " + h.address))) {
      problems.push("Only inactive test or private locations were found. Add the actual shop name and address in Rates & Shops.");
    } else {
      problems.push("All real shops are inactive and closed. Choose Open for live orders on the correct shop.");
    }
  } else if (!real.some(acceptsOrders)) {
    problems.push("All active shops are closed. Set an active shop to Open or Busy.");
  }
  if (production && hubs.some(h => h.is_active && isSampleHub(h))) {
    problems.push("Replace or deactivate the active sample print hubs.");
  }
  return problems;
}
