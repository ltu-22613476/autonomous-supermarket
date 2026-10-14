import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../db.js";
import { runSimulation } from "../sim/simulate.js";
import { assurance } from "../reports/assurance.js";
import config from "../sim/config.js";

const db = openDb(":memory:");
const { runId, durationMs } = runSimulation(db, { seed: 42 });
const count = (sql, d = db, id = runId) => d.prepare(sql).get({ run: id }).n;

test("run is completed, 60/60 days, within a few seconds", () => {
  assert.equal(db.prepare("SELECT status FROM runs WHERE run_id = ?").get(runId).status, "completed");
  assert.equal(count("SELECT count(DISTINCT day) n FROM days WHERE run_id = @run"), 60);
  assert.ok(durationMs < 5000, `took ${durationMs} ms`);
});

test("a fresh run passes all 16 Commercial Assurance checks", () => {
  const a = assurance(db, runId);
  const failed = a.checks.filter((c) => c.status !== "PASS");
  assert.equal(a.checks.length, 16);
  assert.deepEqual(failed.map((c) => `#${c.id} ${c.name}: ${JSON.stringify(c.failures[0])}`), []);
  assert.equal(a.overall, "PASS");
});

test("assurance detects corrupted history (checks are not vacuous)", () => {
  const d = openDb(":memory:");
  const { runId: id } = runSimulation(d, { seed: 9 });
  for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all()) d.exec(`DROP TRIGGER ${name}`);
  const cases = [
    ["transaction total changed", "UPDATE transactions SET total_cents = total_cents + 100 WHERE run_id = @run AND txn_id = 5", [8, 9]],
    ["phantom sale movement",
      "INSERT INTO inventory_movements (run_id, seq, day, product_id, lot_id, type, qty, ref) SELECT run_id, 9999999, 30, product_id, lot_id, 'SALE', -5, '1' FROM lots WHERE run_id = @run AND lot_id = 1",
      [3, 4, 5]],
    ["day revenue inflated", "UPDATE days SET revenue_cents = revenue_cents + 500, closing_cash_cents = closing_cash_cents + 500 WHERE run_id = @run AND day = 20", [9, 12]],
    ["expired lot sold", "UPDATE inventory_movements SET day = (SELECT expiry_day FROM lots l WHERE l.run_id = inventory_movements.run_id AND l.lot_id = inventory_movements.lot_id) WHERE run_id = @run AND seq = (SELECT min(m.seq) FROM inventory_movements m JOIN lots l USING (run_id, lot_id) WHERE m.run_id = @run AND m.type = 'SALE' AND l.expiry_day IS NOT NULL)", [7]],
    ["order received late", "UPDATE lots SET received_day = received_day + 1 WHERE run_id = @run AND lot_id = (SELECT min(lot_id) FROM lots WHERE run_id = @run AND source = 'ORDER' AND expiry_day IS NULL)", [13]],
    ["config edited", "UPDATE runs SET config_json = config_json || ' ' WHERE run_id = @run", [1]],
  ];
  for (const [what, sql, expectFail] of cases) {
    d.exec("SAVEPOINT tamper");
    d.prepare(sql).run({ run: id });
    const failed = assurance(d, id).checks.filter((c) => c.status === "FAIL").map((c) => c.id);
    d.exec("ROLLBACK TO tamper; RELEASE tamper");
    for (const n of expectFail) assert.ok(failed.includes(n), `${what}: expected check #${n} to FAIL, failed: ${failed}`);
  }
  assert.equal(assurance(d, id).checks.find((c) => c.id === 16).status, "FAIL");
});

test("one-day lead time and final-day rule recorded as events", () => {
  assert.equal(count("SELECT count(*) n FROM orders WHERE run_id = @run AND day_placed = 60"), 0);
  assert.equal(count("SELECT count(*) n FROM brain_events WHERE run_id = @run AND type = 'FINAL_DAY_NO_ORDER' AND day = 60"), 1);
  assert.equal(count("SELECT count(*) n FROM days WHERE run_id = @run AND day = 1 AND opening_cash_cents = " + config.finance.openingCashCents), 1);
});

test("cash constraint binds under pressure: orders trimmed, never overspent, still reconciles", () => {
  const tight = structuredClone(config);
  tight.finance.openingCashCents = 50_000;
  tight.brain.policies.ambient.reorderPointDays = 40;
  tight.brain.policies.ambient.orderUpToDays = 45;
  const d = openDb(":memory:");
  const { runId: id } = runSimulation(d, { seed: 1, config: tight });
  assert.ok(count("SELECT count(*) n FROM orders WHERE run_id = @run AND constrained = 1", d, id) > 0);
  assert.ok(count("SELECT count(*) n FROM brain_events WHERE run_id = @run AND type = 'CASH_CONSTRAINED'", d, id) > 0);
  assert.equal(count("SELECT count(*) n FROM orders WHERE run_id = @run AND cost_cents > cash_before_cents", d, id), 0);
  assert.equal(assurance(d, id).overall, "PASS");
});

test("same seed reproduces the same history", () => {
  const d = openDb(":memory:");
  const { runId: id } = runSimulation(d, { seed: 42 });
  const days = (x, r) => x.prepare("SELECT customers, revenue_cents, closing_cash_cents FROM days WHERE run_id = ? ORDER BY day").all(r);
  assert.deepEqual(days(d, id), days(db, runId));
});
