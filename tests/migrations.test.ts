import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

/** PostgreSQL itself runs in WASM. These tests never connect to a Supabase project. */
const db = new PGlite({ extensions: { pgcrypto } });
const migrationsDir = resolve(process.cwd(), "supabase/migrations");
const migrationFiles = readdirSync(migrationsDir).filter(name => name.endsWith(".sql")).sort();
const migrationSql = (name: string) => readFileSync(resolve(migrationsDir, name), "utf8").replace(/^\uFEFF/, "");
let hubId: string;

async function one<T>(sql: string, parameters: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, parameters)).rows[0];
}

beforeAll(async () => {
  // Supabase-owned roles and Storage tables are represented with a minimal
  // fixture. Application tables/functions/policies come from the real migrations.
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema storage;
    create table storage.buckets (
      id text primary key, name text, public boolean default false,
      file_size_limit bigint, allowed_mime_types text[]
    );
    create table storage.objects (
      id uuid primary key default gen_random_uuid(), bucket_id text, name text
    );
    create publication supabase_realtime;
  `);
  for (const name of migrationFiles) await db.exec(migrationSql(name));
  await db.exec("set role service_role");
  hubId = (await one<{ id: string }>("select id from public.print_hubs limit 1")).id;
}, 30_000);

afterAll(async () => { await db.close(); });

function payload() {
  const id = randomUUID();
  return {
    order: {
      id, order_number: `VP-${id.slice(0, 8)}`, pickup_pin: "1234", access_token_hash: "a".repeat(64),
      customer_name: "Migration test", customer_phone: "9876543210", hub_id: hubId,
      fulfillment_type: "pickup", delivery_address: null, total_amount: 4,
    },
    items: [{
      id: randomUUID(), file_name: "test.pdf", file_storage_path: `${id}/test.pdf`, detected_pages: 2,
      page_range: "all", billable_pages: 2, color_mode: "bw", sides: "single", paper_type: "A4-75",
      orientation: "auto", binding: "loose", copies: 1, item_total: 4,
    }],
  };
}
async function createOrder() {
  const data = payload();
  await db.query("select public.velox_create_order($1::jsonb,$2::jsonb)", [JSON.stringify(data.order), JSON.stringify(data.items)]);
  return data;
}

// Each scenario uses its own order; no tests depend on a previous scenario's state.
describe("Supabase migrations and restricted database operations", () => {
  it("installs schema v3 and restricts all nine RPCs to the service role", async () => {
    expect((await one<{ version: number }>("select public.velox_schema_version() version")).version).toBe(3);
    const permissions = await db.query<{ proname: string; anon: boolean; authenticated: boolean; service: boolean }>(`
      select p.proname,
        has_function_privilege('anon',p.oid,'EXECUTE') anon,
        has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated,
        has_function_privilege('service_role',p.oid,'EXECUTE') service
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname like 'velox_%'
    `);
    expect(permissions.rows).toHaveLength(9);
    for (const permission of permissions.rows) {
      expect(permission, permission.proname).toMatchObject({ anon: false, authenticated: false, service: true });
    }
    expect(await one("select has_table_privilege('authenticated','public.orders','SELECT') auth_orders, has_table_privilege('anon','public.order_items','SELECT') anon_items, has_table_privilege('authenticated','public.print_hubs','UPDATE') auth_hubs"))
      .toEqual({ auth_orders: false, anon_items: false, auth_hubs: false });
  });

  it("makes an existing shop visible and eligible for ordinary checkout after publication", async () => {
    const { order, items } = payload();
    order.hub_id = randomUUID();
    const id = order.hub_id;
    await db.query("insert into public.print_hubs(id,name,address,is_active,store_status) values ($1,'City Print','15 Main Street',false,'closed')", [id]);
    const checkout = () => db.query("select public.velox_create_order($1::jsonb,$2::jsonb)", [JSON.stringify(order), JSON.stringify(items)]);
    await expect(checkout()).rejects.toThrow("available print hub");
    await db.query("update public.print_hubs set is_active=true, store_status='open' where id=$1 and not is_active and store_status='closed'", [id]);
    await db.exec("set role anon");
    try {
      expect(await one("select is_active, store_status from public.print_hubs where id=$1", [id]))
        .toEqual({ is_active: true, store_status: "open" });
    } finally { await db.exec("set role service_role"); }
    await checkout();
    expect(await one("select hub_id from public.orders where id=$1", [order.id])).toEqual({ hub_id: id });
  });

  it("commits order and items together and rolls back an invalid item", async () => {
    const data = await createOrder();
    expect((await one<{ count: number }>("select count(*)::int count from public.order_items where order_id=$1", [data.order.id])).count).toBe(1);
    const invalid = payload();
    invalid.items[0].copies = 101;
    await expect(db.query("select public.velox_create_order($1::jsonb,$2::jsonb)", [JSON.stringify(invalid.order), JSON.stringify(invalid.items)]))
      .rejects.toThrow("Invalid copy count");
    expect((await one<{ count: number }>("select count(*)::int count from public.orders where id=$1", [invalid.order.id])).count).toBe(0);
    expect((await one<{ count: number }>("select count(*)::int count from public.order_items where order_id=$1", [invalid.order.id])).count).toBe(0);
  });

  it("isolates zero-value tests from ordinary checkout and rejects tests on an open hub", async () => {
    const { order, items } = payload();
    order.order_number = "VP-TEST-12345678";
    const item = { ...items[0], order_id: order.id, file_storage_path: order.id + "/" + items[0].id + "-test.pdf" };
    const args = () => [JSON.stringify(order), JSON.stringify([item])];
    const createTest = () => db.query("select public.velox_create_test_order($1::jsonb,$2::jsonb)", args());
    await expect(createTest()).rejects.toThrow("hidden, closed shop");
    order.hub_id = randomUUID();
    await db.query("insert into public.print_hubs(id,name,address,is_active,store_status) values ($1,'Private shop','Test address',false,'closed')", [order.hub_id]);
    await expect(db.query("select public.velox_create_order($1::jsonb,$2::jsonb)", args())).rejects.toThrow("available print hub");
    await createTest();
    await db.query("select public.velox_set_order_status($1,'printing')", [order.id]);
    expect(await one(`select o.order_status, o.payment_id, o.total_amount::int as total, i.item_total::int as line,
      h.store_status, h.is_active from public.orders o join public.order_items i on i.order_id=o.id
      join public.print_hubs h on h.id=o.hub_id where o.id=$1`, [order.id])).toEqual({
      order_status: "printing", payment_id: null, total: 0, line: 0, store_status: "closed", is_active: false,
    });
  });

  it("binds one provider order, deduplicates confirmation and cannot regress fulfilment", async () => {
    const { order } = await createOrder();
    const providerOrder = `order_${randomUUID()}`;
    const payment = `pay_${randomUUID()}`;
    const event = `event_${randomUUID()}`;
    await db.query("select public.velox_attach_payment_order($1,$2)", [order.id, providerOrder]);
    await db.query("select public.velox_attach_payment_order($1,$2)", [order.id, "order_losing_concurrent_request"]);
    expect((await one<{ razorpay_order_id: string }>("select razorpay_order_id from public.orders where id=$1", [order.id])).razorpay_order_id).toBe(providerOrder);
    await expect(db.query("select public.velox_set_order_status($1,$2)", [order.id, "printing"])).rejects.toThrow("Payment must be confirmed");
    await expect(db.query("select public.velox_confirm_payment($1,$2,$3,$4,$5)", [order.id, "order_wrong", payment, "razorpay", event])).rejects.toThrow("different order");
    await db.query("select public.velox_confirm_payment($1,$2,$3,$4,$5)", [order.id, providerOrder, payment, "razorpay", event]);
    await db.query("select public.velox_set_order_status($1,$2)", [order.id, "printing"]);
    await db.query("select public.velox_set_order_status($1,$2)", [order.id, "ready"]);
    await db.query("select public.velox_confirm_payment($1,$2,$3,$4,$5)", [order.id, providerOrder, payment, "razorpay", event]);
    expect((await one<{ order_status: string }>("select order_status from public.orders where id=$1", [order.id])).order_status).toBe("ready");
    expect((await one<{ count: number }>("select count(*)::int count from public.payment_events where event_id=$1", [event])).count).toBe(1);
    await expect(db.query("select public.velox_set_order_status($1,$2)", [order.id, "collected"])).rejects.toThrow("handover code");
    await expect(db.query("select public.velox_set_order_status($1,$2)", [order.id, "printing"])).rejects.toThrow("progress");

    const other = await createOrder();
    await expect(db.query("select public.velox_confirm_payment($1,$2,$3,$4,$5)", [other.order.id, null, payment, "manual", null])).rejects.toThrow();
    expect((await one<{ payment_status: string }>("select payment_status from public.orders where id=$1", [other.order.id])).payment_status).toBe("pending");
  });

  it("persists handover lockout and collects only when a paid, ready order has the correct code", async () => {
    const { order } = await createOrder();
    await db.query("select public.velox_confirm_payment($1,$2,$3,$4,$5)", [order.id, null, `manual_${randomUUID()}`, "manual", null]);
    await db.query("select public.velox_set_order_status($1,$2)", [order.id, "printing"]);
    await db.query("select public.velox_set_order_status($1,$2)", [order.id, "ready"]);
    for (let i = 0; i < 3; i++) {
      expect((await one<{ verdict: { ok: boolean } }>("select public.velox_verify_handover($1,$2) verdict", [order.id, "0000"])).verdict.ok).toBe(false);
    }
    expect((await one<{ verdict: { reason: string } }>("select public.velox_verify_handover($1,$2) verdict", [order.id, order.pickup_pin])).verdict.reason).toBe("locked");
    await db.query("update public.orders set otp_locked_until=now()-interval '1 second' where id=$1", [order.id]);
    expect((await one<{ verdict: { ok: boolean } }>("select public.velox_verify_handover($1,$2) verdict", [order.id, order.pickup_pin])).verdict.ok).toBe(true);
    expect((await one<{ order_status: string }>("select order_status from public.orders where id=$1", [order.id])).order_status).toBe("collected");
    // Byte deletion is performed through Storage API, so SQL does not falsely mark it complete.
    expect((await one<{ is_file_purged: boolean }>("select is_file_purged from public.order_items where order_id=$1", [order.id])).is_file_purged).toBe(false);
  });

  it("limits recovery attempts and rotates access only after phone and PIN verification", async () => {
    const { order } = await createOrder();
    const args = [order.order_number, order.customer_phone, "0000", "b".repeat(64)];
    for (let i = 0; i < 5; i++) {
      expect((await one<{ recovered: string | null }>("select public.velox_recover_order_access($1,$2,$3,$4) recovered", args)).recovered).toBeNull();
    }
    args[2] = order.pickup_pin;
    expect((await one<{ recovered: string | null }>("select public.velox_recover_order_access($1,$2,$3,$4) recovered", args)).recovered).toBeNull();
    await db.query("update public.orders set access_locked_until=now()-interval '1 second' where id=$1", [order.id]);
    expect((await one<{ recovered: string | null }>("select public.velox_recover_order_access($1,$2,$3,$4) recovered", args)).recovered).toBe(order.id);
    expect((await one<{ access_token_hash: string }>("select access_token_hash from public.orders where id=$1", [order.id])).access_token_hash).toBe("b".repeat(64));
  });

  it("limits requests with durable database counters", async () => {
    const key = randomUUID();
    for (let i = 0; i < 3; i++) {
      const { verdict } = await one<{ verdict: { allowed: boolean; retryAfter: number } }>("select public.velox_consume_rate_limit($1,$2,$3,$4) verdict", [key, "create", 2, 60_000]);
      expect(verdict.allowed).toBe(i < 2);
      if (i === 2) expect(verdict.retryAfter).toBeGreaterThan(0);
    }
  });

  it("keeps cleanup attempt times private and selects untried orders before failed retries", async () => {
    const first = await createOrder(), second = await createOrder();
    await db.query("update public.orders set order_status='collected' where id in ($1,$2)", [first.order.id, second.order.id]);
    await db.query("update public.orders set purge_attempted_at=now() where id=$1", [first.order.id]);
    const sorted = await db.query<{ id: string }>(`
      select id from public.orders where id in ($1,$2)
      order by purge_attempted_at asc nulls first,created_at,id
    `, [first.order.id, second.order.id]);
    expect(sorted.rows.map(row => row.id)).toEqual([second.order.id, first.order.id]);
    expect(await one("select has_column_privilege('anon','public.orders','purge_attempted_at','SELECT') anon, has_column_privilege('authenticated','public.orders','purge_attempted_at','UPDATE') authenticated"))
      .toEqual({ anon: false, authenticated: false });
  });

  it("can reapply the upgrade without deleting existing orders", async () => {
    const { order } = await createOrder();
    await db.exec("reset role");
    try {
      for (const name of migrationFiles.filter(name => name !== "001_schema.sql")) await db.exec(migrationSql(name));
    } finally { await db.exec("set role service_role"); }
    expect((await one<{ id: string }>("select id from public.orders where id=$1", [order.id])).id).toBe(order.id);
  });
});
