import crypto from "node:crypto";
import fs from "node:fs";
import defaultConfig from "./config.js";
import { createWorld, expectedDailyUnits } from "./world.js";
import { createBrain } from "./brain.js";
import { makeRng, randomSeed } from "./rng.js";
import { validateCatalogue, openingCostCents, policyClass } from "./catalogue.js";

export const loadSeedProducts = () =>
  JSON.parse(fs.readFileSync(new URL("../seed/products.json", import.meta.url), "utf8"));

export function buildCatalogue(config, products, seed) {
  const planned = expectedDailyUnits(config, products);
  const prefRng = makeRng((seed ^ 0x5bd1e995) >>> 0);
  const sd = config.shopping.preferenceSd;
  const rank = [...products].sort((a, b) => planned[b.id] - planned[a.id]).map((p) => p.id);
  return products.map((p) => {
    const i = rank.indexOf(p.id);
    return {
      id: p.id,
      name: p.name,
      category: p.category,
      wholesale_cost: p.wholesale_cost,
      retail_cost: p.retail_cost,
      initial_qty: p.initial_qty,
      perishable: p.perishable,
      shelf_life_days: p.shelf_life_days,
      popularity: p.popularity,
      case_qty: p.case_qty,
      policy_class: policyClass(p, config.brain),
      velocity_class: i < rank.length * 0.2 ? "A" : i < rank.length * 0.5 ? "B" : "C",
      planned_daily_units: Math.round(planned[p.id] * 100) / 100,
      demand_factor: Math.round(Math.exp(prefRng.normal(0, sd) - (sd * sd) / 2) * 1000) / 1000,
    };
  });
}

export function simulate(config, catalogue, seed, runId) {
  const rng = makeRng(seed);
  const world = createWorld(config, catalogue, rng);
  const brain = createBrain(config, catalogue);
  const D = config.store.days;
  const rows = {
    days: [], customers: [], transactions: [], transaction_lines: [], lots: [],
    inventory_movements: [], daily_stock: [], orders: [], cash_ledger: [], brain_events: [],
  };
  const ids = { lot: 0, move: 0, customer: 0, txn: 0, order: 0, event: 0, cash: 0 };
  const lots = Object.fromEntries(catalogue.map((p) => [p.id, []]));
  const stock = (p) => lots[p.id].reduce((s, l) => s + l.qty, 0);

  const move = (day, p, lot, type, qty, ref = null) =>
    rows.inventory_movements.push({
      run_id: runId, seq: ++ids.move, day, product_id: p.id, lot_id: lot.lot_id, type, qty, ref,
    });

  function receive(day, p, qty, source, orderId = null) {
    const lot = {
      lot_id: ++ids.lot,
      expiry_day: p.perishable ? day + p.shelf_life_days : null,
      qty,
    };
    lots[p.id].push(lot);
    rows.lots.push({
      run_id: runId, lot_id: lot.lot_id, product_id: p.id, source, received_day: day,
      expiry_day: lot.expiry_day, qty_received: qty, order_id: orderId,
    });
    move(day, p, lot, source === "OPENING" ? "OPENING" : "RECEIPT", qty, orderId == null ? null : String(orderId));
  }

  function sell(day, p, qty, txnId) {
    let left = qty;
    for (const lot of lots[p.id]) {
      if (!left) break;
      const take = Math.min(lot.qty, left);
      if (!take) continue;
      lot.qty -= take;
      left -= take;
      move(day, p, lot, "SALE", -take, String(txnId));
    }
    lots[p.id] = lots[p.id].filter((l) => l.qty > 0);
  }

  const event = (day, phase, e) =>
    rows.brain_events.push({
      run_id: runId, event_id: ++ids.event, day, phase, type: e.type, product_id: e.product?.id ?? null,
      severity: e.severity, message: e.message, data_json: JSON.stringify(e.data), order_id: e.order?.order_id ?? null,
    });

  const cashEntry = (day, type, amount, balance, ref = null) =>
    rows.cash_ledger.push({ run_id: runId, seq: ++ids.cash, day, type, amount_cents: amount, balance_after_cents: balance, ref });

  for (const p of catalogue) if (p.initial_qty > 0) receive(1, p, p.initial_qty, "OPENING");
  let cash = config.finance.openingCashCents;
  cashEntry(1, "OPENING", cash, cash);
  let pending = [];

  for (let day = 1; day <= D; day++) {
    const cond = world.dayConditions(day);
    const t = Object.fromEntries(
      catalogue.map((p) => [p.id, { opening: stock(p), received: 0, expired: 0, expiredCents: 0, sold: 0, lost: 0, soldOutHour: null }]),
    );

    for (const o of pending) {
      receive(day, o.product, o.approved_qty, "ORDER", o.order_id);
      t[o.product.id].received += o.approved_qty;
    }
    pending = [];
    const expired = [];
    for (const p of catalogue) {
      const gone = lots[p.id].filter((l) => l.expiry_day != null && l.expiry_day <= day);
      if (!gone.length) continue;
      for (const lot of gone) move(day, p, lot, "EXPIRY", -lot.qty);
      lots[p.id] = lots[p.id].filter((l) => !gone.includes(l));
      const units = gone.reduce((s, l) => s + l.qty, 0);
      t[p.id].expired = units;
      t[p.id].expiredCents = units * p.wholesale_cost;
      expired.push({ product: p, units, cents: t[p.id].expiredCents, lots: gone.map((l) => l.lot_id) });
    }
    for (const e of brain.onOpen(day, expired)) event(day, "OPEN", e);

    for (const p of catalogue) if (stock(p) === 0) t[p.id].soldOutHour = config.store.hours[0];
    let revenue = 0, cogs = 0, txns = 0, units = 0;
    const customers = world.customersFor(cond);
    for (const c of customers) {
      const customerId = ++ids.customer;
      const txnId = ids.txn + 1;
      const lines = new Map();

      const buy = (p, qty) => {
        sell(day, p, qty, txnId);
        lines.set(p, (lines.get(p) ?? 0) + qty);
        t[p.id].sold += qty;
        if (stock(p) === 0 && t[p.id].soldOutHour == null) t[p.id].soldOutHour = c.hour;
      };

      for (const [p, want] of c.wanted) {
        const got = Math.min(want, stock(p));
        if (got > 0) buy(p, got);
        if (got === want) continue;
        const sub = got === 0 ? world.substitute(p, want, stock, cond) : null;
        if (sub) buy(sub, want);
        else t[p.id].lost += want - got;
      }

      rows.customers.push({ run_id: runId, customer_id: customerId, day, hour: c.hour, mission: c.mission, purchased: lines.size ? 1 : 0 });
      if (!lines.size) continue;
      ids.txn = txnId;
      let total = 0, items = 0, lineNo = 0;
      for (const [p, qty] of lines) {
        const lineTotal = qty * p.retail_cost;
        rows.transaction_lines.push({
          run_id: runId, txn_id: txnId, line_no: ++lineNo, product_id: p.id, qty,
          retail_cost: p.retail_cost, wholesale_cost: p.wholesale_cost, line_total_cents: lineTotal,
        });
        total += lineTotal;
        items += qty;
        cogs += qty * p.wholesale_cost;
      }
      rows.transactions.push({ run_id: runId, txn_id: txnId, day, hour: c.hour, customer_id: customerId, mission: c.mission, items, total_cents: total });
      revenue += total;
      units += items;
      txns++;
    }

    const openingCash = cash;
    cash += revenue;
    cashEntry(day, "SALES", revenue, cash);

    const snaps = {};
    let closingUnits = 0, closingCents = 0, lost = 0, writeoffUnits = 0, writeoffCents = 0;
    for (const p of catalogue) {
      const s = t[p.id];
      const closing = stock(p);
      const nearExpiry = lots[p.id].filter((l) => l.expiry_day === day + 1).reduce((n, l) => n + l.qty, 0);
      snaps[p.id] = { closing, nearExpiry, sold: s.sold, lost: s.lost, expired: s.expired, soldOutHour: s.soldOutHour };
      rows.daily_stock.push({
        run_id: runId, day, product_id: p.id, opening: s.opening, received: s.received, expired: s.expired,
        sold: s.sold, closing, lost_demand: s.lost, sold_out_hour: s.soldOutHour, near_expiry_units: nearExpiry,
      });
      closingUnits += closing;
      closingCents += closing * p.wholesale_cost;
      lost += s.lost;
      writeoffUnits += s.expired;
      writeoffCents += s.expiredCents;
    }

    const { events, orders } = brain.review(day, snaps, cash, day === D);
    let spend = 0;
    for (const o of orders) {
      o.order_id = ++ids.order;
      rows.orders.push({
        run_id: runId, order_id: o.order_id, day_placed: day, arrival_day: day + 1, product_id: o.product.id,
        requested_qty: o.requested_qty, approved_qty: o.approved_qty, wholesale_cost: o.wholesale_cost,
        cost_cents: o.cost_cents, cash_before_cents: o.cash_before_cents, cash_after_cents: o.cash_after_cents,
        reason: o.reason, constrained: o.constrained,
      });
      if (o.cost_cents > 0) {
        cash -= o.cost_cents;
        spend += o.cost_cents;
        cashEntry(day, "ORDER", -o.cost_cents, cash, String(o.order_id));
      }
      if (o.approved_qty > 0) pending.push(o);
    }
    for (const e of events) event(day, "CLOSE", e);

    rows.days.push({
      run_id: runId, day, date: cond.date, weekday: cond.weekday, is_weekend: cond.type === "weekend" ? 1 : 0,
      weather: cond.wet ? "wet" : "dry", event: cond.event?.name ?? null,
      opening_cash_cents: openingCash, revenue_cents: revenue, cogs_cents: cogs, replenishment_spend_cents: spend,
      closing_cash_cents: cash, customers: customers.length, transactions: txns, units_sold: units, lost_units: lost,
      writeoff_units: writeoffUnits, writeoff_cents: writeoffCents, closing_stock_units: closingUnits,
      closing_inventory_cents: closingCents,
    });
  }
  return rows;
}

function makeRunId(db, now) {
  const p = (n) => String(n).padStart(2, "0");
  const base = `RUN-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const exists = db.prepare("SELECT 1 FROM runs WHERE run_id = ?");
  let id = base;
  for (let n = 2; exists.get(id); n++) id = `${base}-${n}`;
  return id;
}

const insertAll = (db, table, rows) => {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]);
  const stmt = db.prepare(`INSERT INTO ${table} (${cols.join(",")}) VALUES (${cols.map((c) => "@" + c).join(",")})`);
  for (const r of rows) stmt.run(r);
};

const WRITE_ORDER = [
  "customers", "transactions", "transaction_lines", "orders", "lots",
  "inventory_movements", "daily_stock", "cash_ledger", "brain_events", "days",
];

export function runSimulation(db, { seed = randomSeed(), config = defaultConfig, products = loadSeedProducts(), now = new Date() } = {}) {
  const started = performance.now();
  const errors = validateCatalogue(products, config);
  if (errors.length) throw new Error(`Invalid catalogue/config: ${errors.join("; ")}`);

  const catalogue = buildCatalogue(config, products, seed);
  const configJson = JSON.stringify({ ...config, products: catalogue });
  const runId = makeRunId(db, now);
  const rows = simulate(config, catalogue, seed, runId);

  db.transaction(() => {
    db.prepare(
      `INSERT INTO runs (run_id, created_at, status, seed, model_version, config_json, config_sha256, days,
         inventory_budget_cents, opening_inventory_cost_cents, opening_cash_cents)
       VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      runId, now.toISOString(), seed, config.modelVersion, configJson,
      crypto.createHash("sha256").update(configJson).digest("hex"), config.store.days,
      config.finance.inventoryBudgetCents, openingCostCents(products), config.finance.openingCashCents,
    );
    insertAll(db, "run_products", catalogue.map(({ id, ...p }) => ({ run_id: runId, product_id: id, ...p, perishable: p.perishable ? 1 : 0 })));
    for (const table of WRITE_ORDER) insertAll(db, table, rows[table]);
    db.prepare("UPDATE runs SET status = 'completed', completed_at = ?, duration_ms = ? WHERE run_id = ?").run(
      new Date().toISOString(), Math.round(performance.now() - started), runId,
    );
  })();

  return { runId, seed, durationMs: Math.round(performance.now() - started) };
}
