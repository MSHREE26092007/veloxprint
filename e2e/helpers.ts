import { expect, type APIRequestContext } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

export const ADMIN = { "x-velox-admin": "e2e-only-operator-secret-never-use-in-production" };
export const CRON = { authorization: "Bearer e2e-only-cron-secret-never-use-in-production" };

export async function testHub(request: APIRequestContext) {
  const response = await request.put("/api/hubs", { headers: ADMIN, data: {
    name: "QA Print Counter", address: "Test address, Test Campus", latitude: 13.0827, longitude: 80.2707,
    avg_wait_mins: 10, is_active: true, store_status: "open",
  } });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}
export async function pdfBytes() {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 3; i++) pdf.addPage();
  return Buffer.from(await pdf.save());
}
export function orderMeta(hubId: string) {
  return {
    customerName: "QA Customer", customerPhone: "9876543210", hubId, fulfillmentType: "pickup", deliveryAddress: null,
    items: [{
      id: "client-1", fileName: "test.pdf", detectedPages: 1, billablePages: 1, pageRange: "all",
      colorMode: "color", sides: "double", paperType: "A4-75", orientation: "auto", binding: "spiral", copies: 2, itemTotal: 0,
    }],
  };
}
