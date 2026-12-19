"use client";

import { useSyncExternalStore } from "react";
import { fetchHubs, savedOrderAccess, type Hub } from "./api";
import { preferredHub } from "./hubs";

interface Storefront {
  hubs: Hub[];
  status: "loading" | "ready" | "error";
  activeOrder: string | null;
  selectedHubId: string | null;
}

const initial: Storefront = { hubs: [], status: "loading", activeOrder: null, selectedHubId: null };
let current = initial;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let pending: Promise<void> | undefined;

function publish(changes: Partial<Storefront>) {
  current = { ...current, ...changes };
  listeners.forEach(listener => listener());
}

function loadPreferences() {
  let savedId: string | null = null;
  try { savedId = localStorage.getItem("velox_hub"); } catch { /* Optional preference. */ }
  publish({ activeOrder: savedOrderAccess()[0]?.orderNumber ?? null, selectedHubId: savedId });
}

export function selectHub(id: string, remember = true) {
  if (remember) {
    try { localStorage.setItem("velox_hub", id); } catch { /* The selection still works in this tab. */ }
  }
  publish({ selectedHubId: id });
  if (remember) window.dispatchEvent(new CustomEvent("velox-hub-changed", { detail: id }));
}

// The header, order builder and standalone payment page must agree on availability.
export function refreshHubs() {
  if (!pending) {
    pending = fetchHubs().then(hubs => {
      publish({ hubs, status: "ready" });
    }).catch(() => {
      publish({ hubs: [], status: "error" });
    }).finally(() => { pending = undefined; });
  }
  return pending;
}

function refreshVisible() {
  if (document.visibilityState === "visible") void refreshHubs();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    loadPreferences();
    void refreshHubs();
    timer = setInterval(refreshVisible, 30_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("velox-orders-changed", loadPreferences);
    window.addEventListener("storage", loadPreferences);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      clearInterval(timer);
      timer = undefined;
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("velox-orders-changed", loadPreferences);
      window.removeEventListener("storage", loadPreferences);
    }
  };
}

export function useStorefront() {
  const data = useSyncExternalStore(subscribe, () => current, () => initial);
  return { ...data, preferred: preferredHub(data.hubs, data.selectedHubId) };
}
