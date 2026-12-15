import "server-only";
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

/**
 * Server database — SQLite file at data/xerox.db (persistent on disk).
 * This is the real backend store. For multi-instance production, swap this
 * file for Postgres/Supabase — see supabase/migrations/001_schema.sql which
 * mirrors these exact tables. The API routes stay the same.
 */

if (process.env.VERCEL) {
  throw new Error("Local SQLite storage is not supported on Vercel. Configure Supabase before accepting orders.");
}
const DATA_DIR = path.resolve(/*turbopackIgnore: true*/ process.env.VELOX_DATA_DIR || path.join(process.cwd(), "data"));
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
export const UPLOADS_DIR = UPLOAD_DIR;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "xerox.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");

// Acquire the write lock before inspecting columns so concurrent server workers
// cannot both decide to add the same column during a local database upgrade.
db.transaction(() => {
  db.exec(`
  CREATE TABLE IF NOT EXISTS print_hubs (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    address TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1,
    store_status TEXT NOT NULL DEFAULT 'open' CHECK (store_status IN ('open','busy','closed')),
    avg_wait_mins INTEGER NOT NULL DEFAULT 10,
    latitude REAL,
    longitude REAL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL UNIQUE,
    pickup_pin TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    hub_id TEXT REFERENCES print_hubs(id),
    fulfillment_type TEXT NOT NULL DEFAULT 'pickup' CHECK (fulfillment_type IN ('pickup','delivery')),
    delivery_address TEXT,
    total_amount REAL NOT NULL DEFAULT 0,
    payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending','paid')),
    payment_ref TEXT,
    order_status TEXT NOT NULL DEFAULT 'queued' CHECK (order_status IN ('queued','printing','ready','collected')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS order_items (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    file_name TEXT NOT NULL,
    file_storage_path TEXT,
    detected_pages INTEGER NOT NULL DEFAULT 1,
    page_range TEXT NOT NULL DEFAULT 'all',
    billable_pages INTEGER NOT NULL DEFAULT 1,
    color_mode TEXT NOT NULL DEFAULT 'bw',
    sides TEXT NOT NULL DEFAULT 'single',
    paper_type TEXT NOT NULL DEFAULT 'A4-75',
    orientation TEXT NOT NULL DEFAULT 'auto',
    binding TEXT NOT NULL DEFAULT 'loose',
    copies INTEGER NOT NULL DEFAULT 1,
    item_total REAL NOT NULL DEFAULT 0,
    is_file_purged INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS rate_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    bw_single REAL NOT NULL DEFAULT 2,
    bw_double REAL NOT NULL DEFAULT 1.5,
    color_single REAL NOT NULL DEFAULT 10,
    color_double REAL NOT NULL DEFAULT 8,
    a3_multiplier REAL NOT NULL DEFAULT 2,
    glossy_per_page REAL NOT NULL DEFAULT 25,
    binding_spiral REAL NOT NULL DEFAULT 30,
    binding_soft REAL NOT NULL DEFAULT 50,
    lamination_per_sheet REAL NOT NULL DEFAULT 20,
    delivery_fee REAL NOT NULL DEFAULT 25,
    gst_percent REAL NOT NULL DEFAULT 0
  );
  `);

  // Existing local databases are upgraded without deleting orders or uploads.
  const extraOrderColumns: Record<string, string> = {
    access_token_hash: "TEXT",
    access_attempts: "INTEGER NOT NULL DEFAULT 0",
    access_locked_until: "TEXT",
    razorpay_order_id: "TEXT",
    payment_id: "TEXT",
    payment_method: "TEXT",
    purge_attempted_at: "TEXT",
  };
  const existingColumns = new Set((db.prepare("PRAGMA table_info(orders)").all() as { name: string }[]).map(c => c.name));
  for (const [column, definition] of Object.entries(extraOrderColumns)) {
    if (!existingColumns.has(column)) db.exec(`ALTER TABLE orders ADD COLUMN ${column} ${definition}`);
  }
  db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_order_idx ON orders(razorpay_order_id) WHERE razorpay_order_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS orders_payment_id_idx ON orders(payment_id) WHERE payment_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);
  CREATE INDEX IF NOT EXISTS orders_phone_idx ON orders(customer_phone,created_at DESC);
  CREATE INDEX IF NOT EXISTS orders_pending_purge_idx ON orders(purge_attempted_at,created_at,id) WHERE order_status='collected';
  CREATE TABLE IF NOT EXISTS payment_events (
    event_id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id),
    payment_id TEXT NOT NULL,
    processed_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS request_limits (
    key TEXT NOT NULL,
    bucket TEXT NOT NULL,
    window_start INTEGER NOT NULL,
    hits INTEGER NOT NULL,
    PRIMARY KEY(key,bucket)
  );
  `);

  // ── migrations for existing databases (idempotent) ──────────────────────────
  const orderCols = db.prepare("PRAGMA table_info(orders)").all() as { name: string }[];
  if (!orderCols.some(c => c.name === "otp_attempts")) db.exec("ALTER TABLE orders ADD COLUMN otp_attempts INTEGER NOT NULL DEFAULT 0");
  if (!orderCols.some(c => c.name === "otp_locked_until")) db.exec("ALTER TABLE orders ADD COLUMN otp_locked_until TEXT");
  if (!orderCols.some(c => c.name === "otp_verified_at")) db.exec("ALTER TABLE orders ADD COLUMN otp_verified_at TEXT");

  const hubCols = db.prepare("PRAGMA table_info(print_hubs)").all() as { name: string }[];
  if (!hubCols.some(c => c.name === "latitude")) db.exec("ALTER TABLE print_hubs ADD COLUMN latitude REAL");
  if (!hubCols.some(c => c.name === "longitude")) db.exec("ALTER TABLE print_hubs ADD COLUMN longitude REAL");

  const hubCount = db.prepare("SELECT COUNT(*) c FROM print_hubs").get() as { c: number };
  if (!hubCount.c && (process.env.NODE_ENV !== "production" || process.env.VELOX_SEED_DEMO === "true")) {
    const ins = db.prepare("INSERT INTO print_hubs (id,name,address,avg_wait_mins,store_status,latitude,longitude) VALUES (?,?,?,?,?,?,?)");
    ins.run("hub-1", "Campus Gate Hub", "Main Campus Gate, College Road", 10, "open", 28.6315, 77.2170);
    ins.run("hub-2", "Central Library Kiosk", "Central Library, Ground Floor", 15, "open", 28.6345, 77.2195);
    ins.run("hub-3", "Market Square Express", "Shop 12, Market Square", 8, "busy", 28.6288, 77.2142);
  }

  db.prepare("INSERT OR IGNORE INTO rate_settings (id) VALUES (1)").run();
}).immediate();

export default db;

