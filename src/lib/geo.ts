"use client";
import { useCallback, useEffect, useState } from "react";

export interface UserLocation {
  lat: number;
  lng: number;
  accuracy: number; // metres
}

export type LocationStatus = "idle" | "locating" | "granted" | "denied" | "unavailable" | "error";

/** Great-circle distance in kilometres. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(1, Math.round(km * 1000))} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** Hub shape needed for ranking — kept structural so it works with PrintHub. */
interface RankableHub {
  id: string;
  is_active?: boolean;
  store_status: "open" | "busy" | "closed";
  latitude?: number | null;
  longitude?: number | null;
}

export type RankedHub<T extends RankableHub> = { hub: T; dist: number | null };

/**
 * Sort hubs nearest-first for a location. Hubs without coordinates sink to the
 * bottom (never filtered out — customers can always pick any hub).
 */
export function rankHubsByDistance<T extends RankableHub>(
  hubs: T[],
  loc: { lat: number; lng: number } | null,
): RankedHub<T>[] {
  const measured = hubs.map(hub => ({
    hub,
    dist: loc && typeof hub.latitude === "number" && Number.isFinite(hub.latitude) && Math.abs(hub.latitude) <= 90 && typeof hub.longitude === "number" && Number.isFinite(hub.longitude) && Math.abs(hub.longitude) <= 180
      ? distanceKm(loc, { lat: hub.latitude, lng: hub.longitude })
      : null,
  }));
  if (!loc) return measured;
  return measured.sort((a, b) => {
    if (a.dist === null && b.dist === null) return 0;
    if (a.dist === null) return 1;
    if (b.dist === null) return -1;
    return a.dist - b.dist;
  });
}

/** Nearest hub that is open and has coordinates; falls back to nearest known hub. */
export function pickNearestHub<T extends RankableHub>(ranked: RankedHub<T>[]): T | null {
  const available = ranked.filter(entry => entry.hub.is_active !== false && entry.hub.store_status !== "closed");
  return (available.find(entry => entry.hub.store_status === "open" && entry.dist !== null) ?? available.find(entry => entry.dist !== null) ?? available[0])?.hub ?? null;
}

/** Map a browser GeolocationPositionError to a friendly message. */
export function locationErrorMessage(code: number): string {
  switch (code) {
    case 1: return "Location permission denied. Allow location in your browser settings, or pick your hub manually below.";
    case 2: return "Your position couldn't be determined. Check GPS/network, or pick your hub manually.";
    case 3: return "Location timed out. Try again or pick your hub manually.";
    default: return "Location isn't available on this device. Pick your hub manually.";
  }
}

export function useGeolocation() {
  const [loc, setLoc] = useState<UserLocation | null>(null);
  useEffect(() => {
    // Remove precise coordinates saved by previous versions.
    try { localStorage.removeItem("velox_location"); } catch {}
  }, []);
  const [status, setStatus] = useState<LocationStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const request = useCallback((onFix: (fix: UserLocation) => void) => {
    setLoc(null);
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setStatus("unavailable");
      setError(locationErrorMessage(0));
      return;
    }
    setStatus("locating");
    setError(null);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const fix: UserLocation = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        };
        setLoc(fix);
        setStatus("granted");
        onFix(fix);
      },
      err => {
        setStatus(err.code === 1 ? "denied" : err.code === 2 ? "unavailable" : "error");
        setError(locationErrorMessage(err.code));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }, []);

  return { loc, status, error, request };
}


export async function lookupAddress({ lat, lng }: UserLocation): Promise<string> {
  const url = new URL(process.env.NEXT_PUBLIC_REVERSE_GEOCODER_URL || "https://nominatim.openstreetmap.org/reverse");
  url.search = new URLSearchParams({ format: "jsonv2", lat: String(lat), lon: String(lng) }).toString();
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000), credentials: "omit", referrerPolicy: "origin",
  });
  if (!response.ok) throw new Error("Address lookup failed");
  const { display_name } = await response.json();
  if (typeof display_name !== "string" || !display_name.trim()) throw new Error("No address found");
  return display_name.trim();
}
