"use client";

import { useSyncExternalStore } from "react";
import { fetchHubs, savedOrderAccess, type Hub } from "@/lib/api";

interface ShopStatus {
  state: "loading" | "ready" | "error";
  hubs: Hub[];
  activeOrder: string | null;
  selectedHubId: string | null;
}

const initial: ShopStatus = { state: "loading", hubs: [], activeOrder: null, selectedHubId: null };
let cache = initial;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let pending: Promise<void> | null = null;

async function load() {
  let selectedHubId: string | null = null;
  try { selectedHubId = localStorage.getItem("velox_hub"); } catch { /* Optional preference. */ }
  const latestPass = () => savedOrderAccess()[0]?.orderNumber ?? null;
  try {
    const hubs = await fetchHubs();
    cache = { state: "ready", hubs, activeOrder: latestPass(), selectedHubId };
  } catch {
    // Never leave an old checkout or standalone payment option enabled after a failed refresh.
    cache = { state: "error", hubs: [], activeOrder: latestPass(), selectedHubId };
  }
  listeners.forEach(listener => listener());
}

export function refreshShops() {
  if (!pending) pending = load().finally(() => { pending = null; });
  return pending;
}

function refreshVisible() {
  if (document.visibilityState === "visible") void refreshShops();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    void refreshShops();
    timer = setInterval(refreshVisible, 15000);
    window.addEventListener("velox-orders-changed", refreshVisible);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || !timer) return;
    clearInterval(timer);
    timer = null;
    window.removeEventListener("velox-orders-changed", refreshVisible);
    window.removeEventListener("focus", refreshVisible);
    document.removeEventListener("visibilitychange", refreshVisible);
  };
}

/** One availability request serves both header layouts, the order form and the UPI page. */
export function useShopStatus() {
  return useSyncExternalStore(subscribe, () => cache, () => initial);
}
