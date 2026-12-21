import "server-only";
import { createHash, createHmac } from "node:crypto";
import { hashOrderAccess, newOrderAccess, secureEquals } from "./guard";
import { ApiError } from "./http";
import { createOrderDb, getOrderAccessHashDb, getOrderDb, type CreateInput } from "./repository";

type Draft = Omit<CreateInput, "accessTokenHash">;

/**
 * One random, browser-held key per review. The order primary key deduplicates
 * concurrent inserts. A separate capability binds retries to the exact draft
 * and documents, and normal PIN recovery can still revoke it. Never log the key.
 */
function checkoutIdentity(key: string, draft: Draft) {
  const secret = Buffer.from(key, "hex");
  const bytes = createHmac("sha256", secret).update(draft.operatorTest ? "velox-test-id-v1" : "velox-order-id-v1").digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  // Validation assigns fresh item IDs on each request. Only compare the validated content.
  const content = JSON.stringify({
    customerName: draft.customerName, customerPhone: draft.customerPhone, hubId: draft.hubId,
    fulfillment: draft.fulfillmentType, address: draft.deliveryAddress, total: draft.expectedTotalPaise,
    items: draft.items.map(item => ({ ...item, id: undefined })),
    files: draft.files.map(file => createHash("sha256").update(file.bytes).digest("hex")),
  });
  const token = createHmac("sha256", secret).update(draft.operatorTest ? "velox-test-access-v1:" : "velox-order-access-v1:").update(content).digest("base64url");
  return { id, token, hash: hashOrderAccess(token) };
}

export async function submitCheckout(draft: Draft, key?: string) {
  if (key === undefined) {
    const access = newOrderAccess();
    const order = await createOrderDb({ ...draft, accessTokenHash: access.hash });
    return { order, token: access.token, replay: false };
  }
  if (!/^[a-f0-9]{64}$/.test(key)) throw new ApiError("Invalid checkout request. Review your order again.");
  const { id, hash, token } = checkoutIdentity(key, draft);
  async function previousOrder() {
    const order = await getOrderDb(id);
    if (!order) return null;
    const stored = await getOrderAccessHashDb(id);
    if (!stored || !secureEquals(stored, hash))
      throw new ApiError("This checkout has already been used. Check your saved orders or contact the shop.", 409);
    return order;
  }

  const previous = await previousOrder();
  if (previous) return { order: previous, token, replay: true };
  try {
    const order = await createOrderDb({ ...draft, accessTokenHash: hash }, id);
    return { order, token, replay: false };
  } catch (error) {
    // Another request can win the primary-key race, or the response can be lost after commit.
    const committed = await previousOrder();
    if (committed) return { order: committed, token, replay: true };
    throw error;
  }
}
