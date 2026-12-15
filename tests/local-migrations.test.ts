import { expect, it } from "vitest";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import ts from "typescript";

it("serializes simultaneous SQLite upgrades and preserves existing order data", async () => {
  const directory = mkdtempSync(join(tmpdir(), "velox-migration-"));
  const filename = join(directory, "xerox.db");
  const legacy = new Database(filename);
  legacy.pragma("journal_mode = WAL");
  legacy.exec(`
    CREATE TABLE orders (
      id TEXT PRIMARY KEY, order_number TEXT NOT NULL UNIQUE, pickup_pin TEXT NOT NULL,
      customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL, hub_id TEXT,
      fulfillment_type TEXT NOT NULL DEFAULT 'pickup', delivery_address TEXT,
      total_amount REAL NOT NULL DEFAULT 0, payment_status TEXT NOT NULL DEFAULT 'pending',
      payment_ref TEXT, order_status TEXT NOT NULL DEFAULT 'queued',
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    INSERT INTO orders(id,order_number,pickup_pin,customer_name,customer_phone)
      VALUES('legacy-order','VP-1000','1234','Existing customer','9876543210');
  `);
  legacy.close();
  // Each worker loads the real initialization module with its own connection.
  // Only the Next.js import boundary marker is omitted outside its runtime.
  const source = ts.transpileModule(readFileSync(resolve("src/lib/server/db.ts"), "utf8").replace('import "server-only";', ""), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const workers = Array.from({ length: 3 }, () => new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    parentPort.once('message', () => {
      try {
        const loaded = { exports: {} };
        new Function('require', 'module', 'exports', workerData.source)(require, loaded, loaded.exports);
        loaded.exports.default.close();
        parentPort.postMessage('complete');
      } catch (error) { throw error; }
    });
    parentPort.postMessage('ready');
  `, {
    eval: true, workerData: { source },
    env: { ...process.env, VELOX_DATA_DIR: directory, VERCEL: "" },
  }));
  try {
    await Promise.all(workers.map(worker => new Promise<void>((resolveReady, reject) => {
      worker.once("error", reject);
      worker.once("message", message => message === "ready" ? resolveReady() : reject(new Error("Unexpected startup state")));
    })));
    const completed = workers.map(worker => new Promise<void>((resolveComplete, reject) => {
      worker.once("error", reject);
      worker.once("message", message => message === "complete" ? resolveComplete() : reject(new Error("Upgrade did not complete")));
    }));
    for (const worker of workers) worker.postMessage("start");
    await Promise.all(completed);
    const upgraded = new Database(filename);
    try {
      const columns = (upgraded.prepare("PRAGMA table_info(orders)").all() as { name: string }[]).map(column => column.name);
      expect(columns).toEqual(expect.arrayContaining(["access_token_hash", "payment_id", "otp_attempts", "purge_attempted_at"]));
      expect(new Set(columns).size).toBe(columns.length);
      expect(upgraded.prepare("SELECT customer_name,purge_attempted_at FROM orders WHERE id='legacy-order'").get())
        .toEqual({ customer_name: "Existing customer", purge_attempted_at: null });
      expect(upgraded.prepare("SELECT count(*) count FROM print_hubs").get()).toEqual({ count: 3 });
    } finally { upgraded.close(); }
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
    rmSync(directory, { recursive: true, force: true });
  }
}, 15_000);
