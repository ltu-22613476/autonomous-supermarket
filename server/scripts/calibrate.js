import { openDb } from "../db.js";
import { runSimulation } from "../sim/simulate.js";
import { EVENT_TYPES } from "../sim/brain.js";

const i = process.argv.indexOf("--seed");
const seed = i > 0 ? Number(process.argv[i + 1]) : undefined;
const db = openDb(":memory:");
const { runId, durationMs, seed: used } = runSimulation(db, { seed });
const q = (sql) => db.prepare(sql).get(runId);
const all = (sql) => db.prepare(sql).all(runId);
const $ = (c) => (c / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });

const t = q(`SELECT sum(customers) c, sum(transactions) tx, sum(units_sold) u, sum(revenue_cents) rev, sum(cogs_cents) cogs,
  sum(writeoff_cents) wo, sum(writeoff_units) wou, sum(lost_units) lost, sum(replenishment_spend_cents) spend FROM days WHERE run_id = ?`);
const last = q("SELECT closing_cash_cents cash, closing_inventory_cents inv FROM days WHERE run_id = ? ORDER BY day DESC LIMIT 1");
const wk = all(`SELECT is_weekend, avg(customers) c, avg(revenue_cents) rev, avg(1.0 * units_sold / transactions) basket
  FROM days WHERE run_id = ? GROUP BY is_weekend`);
const orders = q("SELECT count(*) n, sum(constrained) cons FROM orders WHERE run_id = ?");

console.log(`${runId}  seed ${used}  ${durationMs} ms\n`);
console.table({
  customers: t.c, transactions: t.tx, "units sold": t.u, revenue: $(t.rev), COGS: $(t.cogs),
  "gross profit": $(t.rev - t.cogs), "gross margin": ((1 - t.cogs / t.rev) * 100).toFixed(1) + "%",
  "write-off": `${$(t.wo)} (${t.wou} units, ${((t.wo / t.cogs) * 100).toFixed(1)}% of COGS)`,
  "lost demand units": t.lost, "replenishment spend": $(t.spend), orders: `${orders.n} (${orders.cons} cash-constrained)`,
  "closing cash": $(last.cash), "closing inventory": $(last.inv),
  "avg transaction": $(t.rev / t.tx), "avg basket units": (t.u / t.tx).toFixed(2),
});
console.table(wk.map((r) => ({ day: r.is_weekend ? "weekend" : "weekday", customers: r.c.toFixed(0), revenue: $(r.rev), basket: r.basket.toFixed(2) })));

const ev = Object.fromEntries(all("SELECT type, count(*) n FROM brain_events WHERE run_id = ? GROUP BY type").map((r) => [r.type, r.n]));
console.table(Object.fromEntries(EVENT_TYPES.map((k) => [k, ev[k] ?? 0])));

console.log("Category results:");
console.table(all(`SELECT p.category, sum(l.qty) units, sum(l.line_total_cents) rev, sum(l.qty * l.wholesale_cost) cogs
  FROM transaction_lines l JOIN run_products p USING (run_id, product_id) WHERE l.run_id = ? GROUP BY p.category ORDER BY rev DESC`)
  .map((r) => ({ category: r.category, units: r.units, revenue: $(r.rev), margin: ((1 - r.cogs / r.rev) * 100).toFixed(1) + "%" })));

console.log("Most lost demand / most written off:");
console.table(all(`SELECT s.product_id, p.name, sum(s.lost_demand) lost, sum(s.expired) expired, sum(s.sold) sold,
  sum(CASE WHEN s.lost_demand > 0 THEN 1 ELSE 0 END) soldout_days
  FROM daily_stock s JOIN run_products p USING (run_id, product_id) WHERE s.run_id = ?
  GROUP BY s.product_id ORDER BY lost + expired DESC LIMIT 12`));
