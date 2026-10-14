import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../db.js";
import { runSimulation } from "../sim/simulate.js";
import { EVENT_TYPES } from "../sim/brain.js";
import { businessReport, operationsReport } from "../reports/report.js";
import { dailyReport, productLedger, transactionList } from "../reports/daily.js";
import { declaration } from "../reports/declaration.js";
import { findings } from "../reports/findings.js";

const db = openDb(":memory:");
const { runId } = runSimulation(db, { seed: 42 });
const $ = (cents) => `$${Math.round(cents / 100).toLocaleString("en-AU")}`;

test("Part 1 totals agree with the daily rows", () => {
  const b = businessReport(db, runId);
  const sum = (f) => b.shoppers.daily.reduce((s, d) => s + d[f], 0);
  assert.equal(b.store.revenueCents, sum("revenue_cents"));
  assert.equal(b.store.customers, sum("customers"));
  assert.equal(b.categories.reduce((s, c) => s + c.revenueCents, 0), b.store.revenueCents);
  assert.equal(b.products.reduce((s, p) => s + p.units, 0), b.store.unitsSold);
  assert.deepEqual(b.shoppers.weekdayWeekend.map((w) => w.dayType), ["weekday", "weekend"]);
  assert.ok(b.notableDays.some((d) => d.day === 27), "declared event day is listed");
});

test("Part 2 lists every Store Brain event type, including zeros", () => {
  const o = operationsReport(db, runId);
  assert.deepEqual(o.events.map((e) => e.type), EVENT_TYPES);
  assert.equal(o.events.find((e) => e.type === "CASH_CONSTRAINED").count, o.replenishment.constrainedOrders);
  assert.ok(o.cases.length > 0);
});

test("Part 3 has three findings in the required chain, at least one a problem, quoting report figures", () => {
  const f = findings(db, runId).findings;
  const b = businessReport(db, runId);
  assert.equal(f.length, 3);
  assert.ok(f.some((x) => x.kind === "problem"));
  for (const x of f) {
    for (const k of ["observation", "diagnosis", "implication", "recommendation", "limitation"]) assert.ok(x[k]?.length > 40, `${x.id}.${k}`);
    assert.ok(x.evidence.length >= 3 && x.evidence.every((e) => e.link));
  }
  assert.ok(f[0].observation.includes($(b.store.writeoffCents)), "finding 1 quotes the report's write-off total");
  assert.ok(f[2].evidence.some((e) => e.value === $(b.store.closingCashCents)), "finding 3 quotes the report's closing cash");
});

test("Daily Report exists for every day; drill-downs resolve", () => {
  for (let d = 1; d <= 60; d++) assert.equal(dailyReport(db, runId, d).day.day, d);
  assert.equal(dailyReport(db, runId, 61), null);
  const ledger = productLedger(db, runId, "RTE-03");
  assert.equal(ledger.days.length, 60);
  assert.equal(productLedger(db, runId, "NOPE"), null);
  const t = transactionList(db, runId, { day: 3, product: "DRK-01", limit: 5 });
  assert.ok(t.transactions.length > 0 && t.transactions.every((x) => x.day === 3 && x.lines.some((l) => l.product_id === "DRK-01")));
  assert.equal(declaration(db, runId).sections.length, 7);
});
