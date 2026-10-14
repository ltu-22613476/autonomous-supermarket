import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "../db.js";

function freshRun(db, runId = "RUN-TEST") {
  db.prepare(
    `INSERT INTO runs (run_id, created_at, status, seed, model_version, config_json, config_sha256,
       days, inventory_budget_cents, opening_inventory_cost_cents, opening_cash_cents)
     VALUES (?, '2026-10-12T00:00:00Z', 'running', 1, 'test', '{}', 'x', 60, 4000000, 1000, 1500000)`,
  ).run(runId);
  db.prepare(
    `INSERT INTO run_products (run_id, product_id, name, category, wholesale_cost, retail_cost,
       initial_qty, perishable, shelf_life_days, popularity, case_qty, policy_class, velocity_class, planned_daily_units, demand_factor)
     VALUES (?, 'P1', 'Milk 1L', 'dairy', 175, 260, 10, 1, 10, 1, 12, 'chilled', 'A', 5, 1)`,
  ).run(runId);
  db.prepare(
    `INSERT INTO customers (run_id, customer_id, day, hour, mission, purchased) VALUES (?, 1, 1, 8, 'breakfast', 1)`,
  ).run(runId);
  db.prepare(
    `INSERT INTO transactions (run_id, txn_id, day, hour, customer_id, mission, items, total_cents)
     VALUES (?, 1, 1, 8, 1, 'breakfast', 1, 260)`,
  ).run(runId);
  return runId;
}

const complete = (db, runId) =>
  db.prepare(`UPDATE runs SET status = 'completed', completed_at = 'now', duration_ms = 5 WHERE run_id = ?`).run(runId);

const line = (db, runId, productId = "P1", qty = 1, total = 260) =>
  db
    .prepare(
      `INSERT INTO transaction_lines (run_id, txn_id, line_no, product_id, qty, retail_cost, wholesale_cost, line_total_cents)
       VALUES (?, 1, ?, ?, ?, 260, 175, ?)`,
    )
    .run(runId, Math.floor(Math.random() * 1e9), productId, qty, total);

test("schema applies idempotently to an existing file", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sm-")), "t.db");
  openDb(file).close();
  const db = openDb(file);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE type = 'trigger'").get().n, 31);
  db.close();
});

test("history rows cannot be updated or deleted, even while running", () => {
  const db = openDb(":memory:");
  const run = freshRun(db);
  assert.throws(() => db.prepare("UPDATE transactions SET total_cents = 1").run(), /append-only/);
  assert.throws(() => db.prepare("DELETE FROM transactions").run(), /append-only/);
  assert.throws(() => db.prepare("UPDATE run_products SET initial_qty = 0").run(), /append-only/);
});

test("a completed run is sealed: no new history, no config change, no reopening", () => {
  const db = openDb(":memory:");
  const run = freshRun(db);
  const cash = (seq) =>
    db.prepare("INSERT INTO cash_ledger (run_id, seq, day, type, amount_cents, balance_after_cents) VALUES (?, ?, 1, 'SALES', 100, 100)").run(run, seq);
  cash(1);
  complete(db, run);
  assert.throws(() => cash(2), /sealed/);
  assert.throws(() => db.prepare(
    "INSERT INTO days (run_id, day, date, weekday, is_weekend, weather, opening_cash_cents, revenue_cents, cogs_cents, replenishment_spend_cents, closing_cash_cents, customers, transactions, units_sold, lost_units, writeoff_units, writeoff_cents, closing_stock_units, closing_inventory_cents) VALUES (?, 61, 'x', 'Mon', 0, 'dry', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)",
  ).run(run), /sealed/);
  assert.throws(() => db.prepare("UPDATE runs SET status = 'running' WHERE run_id = ?").run(run), /frozen/);
  assert.throws(() => db.prepare("UPDATE runs SET duration_ms = 1 WHERE run_id = ?").run(run), /frozen/);
  assert.throws(() => db.prepare("DELETE FROM runs").run(), /cannot be deleted/);
});

test("frozen config columns cannot change even while running", () => {
  const db = openDb(":memory:");
  const run = freshRun(db);
  assert.throws(() => db.prepare("UPDATE runs SET config_json = '{\"x\":1}' WHERE run_id = ?").run(run), /frozen/);
  assert.throws(() => db.prepare("UPDATE runs SET opening_cash_cents = 1 WHERE run_id = ?").run(run), /frozen/);
});

test("database enforces catalogue, pricing, lead time, cash and stock balance rules", () => {
  const db = openDb(":memory:");
  const run = freshRun(db);
  assert.throws(() => line(db, run, "NOT-IN-CATALOGUE"), /FOREIGN KEY/);
  assert.throws(() => line(db, run, "P1", 2, 260), /CHECK/);

  const order = db.prepare(
    `INSERT INTO orders (run_id, order_id, day_placed, arrival_day, product_id, requested_qty, approved_qty,
       wholesale_cost, cost_cents, cash_before_cents, cash_after_cents, reason, constrained)
     VALUES (?, ?, 1, ?, 'P1', ?, ?, 175, ?, ?, ?, 'test', ?)`,
  );
  order.run(run, 1, 2, 12, 12, 2100, 5000, 2900, 0);
  assert.throws(() => order.run(run, 2, 3, 12, 12, 2100, 5000, 2900, 0), /CHECK/);
  assert.throws(() => order.run(run, 3, 2, 12, 12, 2100, 1000, -1100, 0), /CHECK/);
  assert.throws(() => order.run(run, 4, 2, 12, 6, 1050, 5000, 3950, 0), /CHECK/);

  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO daily_stock (run_id, day, product_id, opening, received, expired, sold, closing, lost_demand, near_expiry_units)
           VALUES (?, 1, 'P1', 10, 0, 0, 3, 8, 0, 0)`,
        )
        .run(run),
    /CHECK/,
  );
});
