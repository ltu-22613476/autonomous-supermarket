import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_DB_FILE = path.join(here, "../data/supermarket.db");

const HIGH_VOLUME = new Set(["customers", "transactions", "transaction_lines", "inventory_movements"]);
export const RUN_TABLES = [
  "run_products",
  "days",
  "customers",
  "transactions",
  "transaction_lines",
  "lots",
  "inventory_movements",
  "daily_stock",
  "orders",
  "cash_ledger",
  "brain_events",
];

const guards = RUN_TABLES.map(
  (t) => `
CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t}
BEGIN SELECT RAISE(ABORT, '${t} is append-only history: UPDATE is not allowed'); END;
CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t}
BEGIN SELECT RAISE(ABORT, '${t} is append-only history: DELETE is not allowed'); END;` +
    (HIGH_VOLUME.has(t)
      ? ""
      : `
CREATE TRIGGER IF NOT EXISTS ${t}_sealed BEFORE INSERT ON ${t}
WHEN (SELECT status FROM runs WHERE run_id = NEW.run_id) IS NOT 'running'
BEGIN SELECT RAISE(ABORT, '${t}: run is not running; completed history is sealed'); END;`),
).join("\n");

const runGuards = `
CREATE TRIGGER IF NOT EXISTS runs_no_delete BEFORE DELETE ON runs
BEGIN SELECT RAISE(ABORT, 'runs cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS runs_frozen BEFORE UPDATE ON runs
WHEN OLD.status <> 'running'
  OR NEW.run_id IS NOT OLD.run_id
  OR NEW.created_at IS NOT OLD.created_at
  OR NEW.seed IS NOT OLD.seed
  OR NEW.model_version IS NOT OLD.model_version
  OR NEW.config_json IS NOT OLD.config_json
  OR NEW.config_sha256 IS NOT OLD.config_sha256
  OR NEW.days IS NOT OLD.days
  OR NEW.inventory_budget_cents IS NOT OLD.inventory_budget_cents
  OR NEW.opening_inventory_cost_cents IS NOT OLD.opening_inventory_cost_cents
  OR NEW.opening_cash_cents IS NOT OLD.opening_cash_cents
BEGIN SELECT RAISE(ABORT, 'run config is frozen and completed runs are immutable'); END;`;

export function openDb(file = process.env.DB_FILE || DEFAULT_DB_FILE) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("foreign_keys = ON");
  db.exec(fs.readFileSync(path.join(here, "schema.sql"), "utf8"));
  db.exec(guards + runGuards);
  return db;
}

export const getSubmittedRunId = (db) =>
  db.prepare("SELECT value FROM meta WHERE key = 'submitted_run_id'").get()?.value ?? null;
