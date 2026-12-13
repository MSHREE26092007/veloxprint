import { describe, expect, it } from "vitest";
import { distanceKm, formatDistance, pickNearestHub, rankHubsByDistance } from "../geo";

type H = {
  id: string;
  name: string;
  store_status: "open" | "busy" | "closed";
  latitude?: number | null;
  longitude?: number | null;
};

// Seeded demo hubs near 28.6315, 77.2170 (see src/lib/server/db.ts).
const hubs: H[] = [
  { id: "hub-1", name: "Campus Gate Hub", store_status: "open", latitude: 28.6315, longitude: 77.217 },
  { id: "hub-2", name: "Central Library Kiosk", store_status: "open", latitude: 28.6345, longitude: 77.2195 },
  { id: "hub-3", name: "Market Square Express", store_status: "busy", latitude: 28.6288, longitude: 77.2142 },
];

const me = { lat: 28.6315, lng: 77.217 };

describe("distanceKm", () => {
  it("is zero for the same point", () => {
    expect(distanceKm(me, me)).toBe(0);
  });

  it("measures campus-to-library realistically (< 1 km)", () => {
    const d = distanceKm(me, { lat: 28.6345, lng: 77.2195 });
    expect(d).toBeGreaterThan(0.3);
    expect(d).toBeLessThan(0.5);
  });
});

describe("formatDistance", () => {
  it("uses metres under 1 km", () => {
    expect(formatDistance(0.012)).toBe("12 m");
    expect(formatDistance(0.0004)).toBe("1 m");
  });

  it("uses one decimal for nearby kilometres", () => {
    expect(formatDistance(0.999)).toBe("999 m");
    expect(formatDistance(1.24)).toBe("1.2 km");
    expect(formatDistance(4.26)).toBe("4.3 km");
  });

  it("rounds whole kilometres when far", () => {
    expect(formatDistance(23.4)).toBe("23 km");
  });
});

describe("rankHubsByDistance", () => {
  it("orders nearest first and hides distances without a fix", () => {
    const ranked = rankHubsByDistance(hubs, me);
    expect(ranked.map(r => r.hub.id)).toEqual(["hub-1", "hub-3", "hub-2"]);
    expect(ranked[0].dist).toBe(0);

    const noFix = rankHubsByDistance(hubs, null);
    expect(noFix.map(r => r.dist)).toEqual([null, null, null]);
  });

  it("keeps coordinate-less hubs last instead of dropping them", () => {
    const mixed: H[] = [
      { id: "no-coords", name: "Unknown", store_status: "open", latitude: null, longitude: null },
      { id: "far", name: "Far", store_status: "open", latitude: 28.75, longitude: 77.3 },
      { id: "near", name: "Near", store_status: "open", latitude: 28.632, longitude: 77.2175 },
    ];
    const ranked = rankHubsByDistance(mixed, me);
    expect(ranked.map(r => r.hub.id)).toEqual(["near", "far", "no-coords"]);
  });
});

describe("pickNearestHub", () => {
  it("auto-selects the nearest OPEN hub", () => {
    // hub-3 is 0.4 km away but busy; hub-1 is open and closest.
    expect(pickNearestHub(rankHubsByDistance(hubs, me))?.id).toBe("hub-1");

    const nearestIsBusy: H[] = [
      { id: "busy-near", name: "Busy", store_status: "busy", latitude: 28.6315, longitude: 77.217 },
      { id: "open-far", name: "Open", store_status: "open", latitude: 28.64, longitude: 77.225 },
    ];
    expect(pickNearestHub(rankHubsByDistance(nearestIsBusy, me))?.id).toBe("open-far");
  });

  it("still returns a hub when nothing is open or located", () => {
    const allClosed: H[] = [
      { id: "closed-near", name: "Closed", store_status: "closed", latitude: 28.6316, longitude: 77.2171 },
    ];
    expect(pickNearestHub(rankHubsByDistance(allClosed, me))?.id).toBe("closed-near");
    expect(pickNearestHub(rankHubsByDistance(allClosed, null))?.id).toBe("closed-near");
  });
});
