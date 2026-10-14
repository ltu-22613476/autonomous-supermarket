import { CATEGORIES } from "../sim/config.js";
import { EVENT_TYPES } from "../sim/brain.js";

export const runQuery = (db, runId) => ({
  all: (sql, params = {}) => db.prepare(sql).all({ run: runId, ...params }),
  get: (sql, params = {}) => db.prepare(sql).get({ run: runId, ...params }),
});

const pct = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : 0);
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;

export function businessReport(db, runId) {
  const run = db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
  if (!run) return null;
  const { all, get } = runQuery(db, runId);
  const config = JSON.parse(run.config_json);
  const D = run.days;

  const t = get(`SELECT sum(customers) customers, sum(transactions) transactions, sum(units_sold) units,
      sum(revenue_cents) revenue, sum(cogs_cents) cogs, sum(writeoff_units) wou, sum(writeoff_cents) wo,
      sum(lost_units) lost, sum(replenishment_spend_cents) spend FROM days WHERE run_id = @run`);
  const end = get(`SELECT closing_cash_cents cash, closing_inventory_cents inv, closing_stock_units units FROM days WHERE run_id = @run AND day = ${D}`);

  const store = {
    customers: t.customers,
    transactions: t.transactions,
    noPurchaseVisits: t.customers - t.transactions,
    unitsSold: t.units,
    revenueCents: t.revenue,
    cogsCents: t.cogs,
    grossProfitCents: t.revenue - t.cogs,
    grossMarginPct: pct(t.revenue - t.cogs, t.revenue),
    writeoffUnits: t.wou,
    writeoffCents: t.wo,
    lostUnits: t.lost,
    openingCashCents: run.opening_cash_cents,
    replenishmentSpendCents: t.spend,
    closingCashCents: end.cash,
    openingInventoryCents: run.opening_inventory_cost_cents,
    closingInventoryCents: end.inv,
    closingStockUnits: end.units,
  };

  const daily = all(`SELECT day, date, weekday, is_weekend, weather, event, customers, transactions, units_sold,
      revenue_cents, cogs_cents, revenue_cents - cogs_cents gross_profit_cents, writeoff_cents, lost_units,
      replenishment_spend_cents, closing_cash_cents FROM days WHERE run_id = @run ORDER BY day`);

  const weekdayWeekend = all(`SELECT CASE is_weekend WHEN 1 THEN 'weekend' ELSE 'weekday' END dayType, count(*) days,
      avg(customers) avgCustomers, avg(transactions) avgTransactions, avg(revenue_cents) avgRevenueCents,
      sum(units_sold) * 1.0 / sum(transactions) avgBasketUnits, sum(revenue_cents) * 1.0 / sum(transactions) avgTransactionCents
    FROM days WHERE run_id = @run GROUP BY is_weekend ORDER BY is_weekend`).map((r) => ({
    ...r,
    avgCustomers: r1(r.avgCustomers),
    avgTransactions: r1(r.avgTransactions),
    avgRevenueCents: Math.round(r.avgRevenueCents),
    avgBasketUnits: r2(r.avgBasketUnits),
    avgTransactionCents: Math.round(r.avgTransactionCents),
  }));

  const nDays = Object.fromEntries(weekdayWeekend.map((w) => [w.dayType, w.days]));
  const hourly = all(`SELECT c.hour, sum(d.is_weekend = 0) weekdayCustomers, sum(d.is_weekend = 1) weekendCustomers,
      coalesce(sum(t.total_cents), 0) revenueCents
    FROM customers c JOIN days d USING (run_id, day)
    LEFT JOIN transactions t ON t.run_id = c.run_id AND t.customer_id = c.customer_id
    WHERE c.run_id = @run GROUP BY c.hour ORDER BY c.hour`).map((h) => ({
    hour: h.hour,
    weekdayAvgCustomers: r1(h.weekdayCustomers / (nDays.weekday || 1)),
    weekendAvgCustomers: r1(h.weekendCustomers / (nDays.weekend || 1)),
    revenueCents: h.revenueCents,
  }));

  const missions = all(`SELECT c.mission, count(*) customers, count(t.txn_id) transactions,
      coalesce(sum(t.items), 0) units, coalesce(sum(t.total_cents), 0) revenueCents
    FROM customers c LEFT JOIN transactions t ON t.run_id = c.run_id AND t.customer_id = c.customer_id
    WHERE c.run_id = @run GROUP BY c.mission ORDER BY customers DESC`).map((m) => ({
    ...m,
    label: config.missions[m.mission]?.label ?? m.mission,
    sharePct: pct(m.customers, t.customers),
    avgBasketUnits: r2(m.units / (m.transactions || 1)),
    avgTransactionCents: Math.round(m.revenueCents / (m.transactions || 1)),
  }));

  const products = productStats(db, runId, D);
  const categories = Object.entries(CATEGORIES)
    .map(([key, label]) => {
      const ps = products.filter((p) => p.category === key);
      const sum = (f) => ps.reduce((s, p) => s + p[f], 0);
      const revenue = sum("revenueCents");
      const cogs = sum("cogsCents");
      return {
        category: key,
        label,
        products: ps.length,
        units: sum("units"),
        revenueCents: revenue,
        cogsCents: cogs,
        grossProfitCents: revenue - cogs,
        marginPct: pct(revenue - cogs, revenue),
        revenueSharePct: pct(revenue, t.revenue),
        writeoffCents: sum("writeoffCents"),
      };
    })
    .sort((a, b) => b.revenueCents - a.revenueCents);

  return {
    runId,
    days: D,
    store,
    shoppers: {
      avgCustomersPerDay: r1(t.customers / D),
      avgTransactionsPerDay: r1(t.transactions / D),
      avgBasketUnits: r2(t.units / t.transactions),
      avgTransactionCents: Math.round(t.revenue / t.transactions),
      weekdayWeekend,
      hourly,
      missions,
      daily,
    },
    categories,
    products,
    notableDays: notableDays(daily, all),
  };
}

export function productStats(db, runId, D) {
  const { all } = runQuery(db, runId);
  return all(`SELECT p.product_id id, p.name, p.category, p.policy_class, p.velocity_class, p.perishable,
        p.retail_cost, p.wholesale_cost, p.planned_daily_units, p.initial_qty,
        coalesce(l.units, 0) units, coalesce(l.revenue, 0) revenueCents, coalesce(l.cogs, 0) cogsCents,
        s.expired writeoffUnits, s.expired * p.wholesale_cost writeoffCents, s.lost lostUnits, s.soldout_days soldOutDays,
        s.closing closingUnits, s.closing * p.wholesale_cost closingValueCents, s.sold_last7,
        (SELECT count(*) FROM brain_events e WHERE e.run_id = p.run_id AND e.product_id = p.product_id AND e.type = 'SLOW_MOVER') slowMoverFlags
      FROM run_products p
      LEFT JOIN (SELECT product_id, sum(qty) units, sum(line_total_cents) revenue, sum(qty * wholesale_cost) cogs
        FROM transaction_lines WHERE run_id = @run GROUP BY product_id) l ON l.product_id = p.product_id
      JOIN (SELECT product_id, sum(expired) expired, sum(lost_demand) lost,
          sum(CASE WHEN closing = 0 OR lost_demand > 0 THEN 1 ELSE 0 END) soldout_days,
          max(CASE WHEN day = ${D} THEN closing END) closing,
          sum(CASE WHEN day > ${D - 7} THEN sold ELSE 0 END) sold_last7
        FROM daily_stock WHERE run_id = @run GROUP BY product_id) s ON s.product_id = p.product_id
      WHERE p.run_id = @run ORDER BY revenueCents DESC`).map((p) => ({
    ...p,
    perishable: !!p.perishable,
    grossProfitCents: p.revenueCents - p.cogsCents,
    unitsPerDay: r2(p.units / D),
    vsPlanPct: Math.round((100 * p.units) / D / p.planned_daily_units),
    writeoffRatePct: pct(p.writeoffUnits, p.units + p.writeoffUnits),
    closingCoverDays: p.sold_last7 ? r1(p.closingUnits / (p.sold_last7 / 7)) : null,
  }));
}

function notableDays(daily, all) {
  const byWeekday = Map.groupBy(daily, (d) => d.weekday);
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const stats = Object.fromEntries(
    [...byWeekday].map(([w, ds]) => {
      const revs = ds.map((d) => d.revenue_cents);
      const m = mean(revs);
      const sd = Math.sqrt(revs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, revs.length - 1));
      return [w, { mean: m, sd, customers: mean(ds.map((d) => d.customers)), atv: mean(ds.map((d) => d.revenue_cents / d.transactions)) }];
    }),
  );
  const money = (c) => `$${(c / 100).toFixed(2)}`;
  const soldOut = Object.fromEntries(
    all(`SELECT day, count(*) n FROM daily_stock WHERE run_id = @run AND lost_demand > 0 GROUP BY day`).map((r) => [r.day, r.n]),
  );
  return daily
    .map((d) => {
      const { mean: m, sd, customers, atv } = stats[d.weekday];
      const z = sd ? (d.revenue_cents - m) / sd : 0;
      const visitsPct = Math.round((100 * (d.customers - customers)) / customers);
      const reasons = [
        `visits ${visitsPct >= 0 ? "+" : ""}${visitsPct}% vs the ${d.weekday} average; average sale ${money(d.revenue_cents / d.transactions)} vs ${money(atv)}`,
      ];
      if (d.event) reasons.push(`declared event: ${d.event}`);
      if (d.weather === "wet") reasons.push("wet day (traffic −10%)");
      if (soldOut[d.day]) reasons.push(`${soldOut[d.day]} product(s) sold out`);
      if (reasons.length === 1) reasons.push("no recorded cause: random variation within the declared ±7% daily noise and mission mix");
      return { day: d.day, date: d.date, weekday: d.weekday, revenueCents: d.revenue_cents, weekdayMeanCents: Math.round(m), z: r2(z), reasons };
    })
    .filter((d) => Math.abs(d.z) >= 2 || d.reasons.some((r) => r.startsWith("declared")));
}

export function operationsReport(db, runId) {
  const run = db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
  if (!run) return null;
  const { all, get } = runQuery(db, runId);
  const D = run.days;
  const products = productStats(db, runId, D);
  const byId = Object.fromEntries(products.map((p) => [p.id, p]));
  const name = (id) => byId[id]?.name ?? id;

  const counts = Object.fromEntries(
    all("SELECT type, count(*) n, count(DISTINCT product_id) products FROM brain_events WHERE run_id = @run GROUP BY type").map((r) => [r.type, r]),
  );
  const events = EVENT_TYPES.map((type) => ({ type, count: counts[type]?.n ?? 0, products: counts[type]?.products ?? 0 }));

  const stockouts = products
    .filter((p) => p.soldOutDays > 0)
    .map((p) => ({
      id: p.id, name: p.name, category: p.category, velocity: p.velocity_class, soldOutDays: p.soldOutDays,
      lostUnits: p.lostUnits, lostRevenueCents: p.lostUnits * p.retail_cost,
      lostGrossProfitCents: p.lostUnits * (p.retail_cost - p.wholesale_cost),
    }))
    .sort((a, b) => b.lostRevenueCents - a.lostRevenueCents || b.soldOutDays - a.soldOutDays);

  const lowStock = all(`SELECT product_id id, count(*) n FROM brain_events WHERE run_id = @run AND type = 'LOW_STOCK'
    GROUP BY product_id ORDER BY n DESC`).map((r) => ({ ...r, name: name(r.id) }));

  const writeoffByCategory = Object.entries(CATEGORIES)
    .map(([key, label]) => {
      const ps = products.filter((p) => p.category === key);
      const units = ps.reduce((s, p) => s + p.writeoffUnits, 0);
      const sold = ps.reduce((s, p) => s + p.units, 0);
      return { category: key, label, units, cents: ps.reduce((s, p) => s + p.writeoffCents, 0), ratePct: pct(units, units + sold) };
    })
    .filter((c) => c.units > 0)
    .sort((a, b) => b.cents - a.cents);
  const writeoffByProduct = products
    .filter((p) => p.writeoffUnits > 0)
    .map((p) => ({ id: p.id, name: p.name, category: p.category, units: p.writeoffUnits, cents: p.writeoffCents, ratePct: p.writeoffRatePct }))
    .sort((a, b) => b.cents - a.cents);

  const slowMovers = all(`SELECT product_id id, min(day) firstDay, max(day) lastDay, count(*) flags,
      (SELECT min(c.day) FROM brain_events c WHERE c.run_id = e.run_id AND c.product_id = e.product_id AND c.type = 'SLOW_MOVER_CLEARED') clearedDay
    FROM brain_events e WHERE run_id = @run AND type = 'SLOW_MOVER' GROUP BY product_id ORDER BY firstDay, id`).map((s) => {
    const p = byId[s.id];
    return {
      ...s, name: p.name, policy: p.policy_class, kind: p.perishable ? "high write-off (perishable)" : "stock high vs sales (ambient)",
      vsPlanPct: p.vsPlanPct, writeoffRatePct: p.writeoffRatePct, closingUnits: p.closingUnits,
      closingValueCents: p.closingValueCents, closingCoverDays: p.closingCoverDays,
    };
  });

  const repl = get(`SELECT count(*) orders, coalesce(sum(approved_qty), 0) units, coalesce(sum(cost_cents), 0) spend,
    coalesce(sum(constrained), 0) constrained, coalesce(sum(requested_qty - approved_qty), 0) unitsCut FROM orders WHERE run_id = @run`);
  const replenishmentByCategory = all(`SELECT p.category, count(*) orders, sum(o.approved_qty) units, sum(o.cost_cents) spendCents
    FROM orders o JOIN run_products p USING (run_id, product_id) WHERE o.run_id = @run GROUP BY p.category ORDER BY spendCents DESC`)
    .map((r) => ({ ...r, label: CATEGORIES[r.category] }));
  const replenishmentDaily = all(`SELECT d.day, count(o.order_id) orders, coalesce(sum(o.approved_qty), 0) units,
      coalesce(sum(o.cost_cents), 0) spendCents, d.closing_cash_cents
    FROM days d LEFT JOIN orders o ON o.run_id = d.run_id AND o.day_placed = d.day WHERE d.run_id = @run GROUP BY d.day ORDER BY d.day`);
  const constrainedOrders = all(`SELECT order_id, day_placed day, product_id id, requested_qty, approved_qty, cash_before_cents
    FROM orders WHERE run_id = @run AND constrained = 1 ORDER BY day_placed LIMIT 50`).map((o) => ({ ...o, name: name(o.id) }));

  const inventoryByCategory = Object.entries(CATEGORIES).map(([key, label]) => {
    const ps = products.filter((p) => p.category === key);
    return { category: key, label, units: ps.reduce((s, p) => s + p.closingUnits, 0), valueCents: ps.reduce((s, p) => s + p.closingValueCents, 0) };
  });
  const cash = get(`SELECT min(closing_cash_cents) minCash, (SELECT day FROM days WHERE run_id = @run ORDER BY closing_cash_cents LIMIT 1) minDay,
    sum(revenue_cents) revenue, sum(replenishment_spend_cents) spend,
    (SELECT closing_cash_cents FROM days WHERE run_id = @run AND day = ${D}) closing FROM days WHERE run_id = @run`);

  const safety = all(`SELECT product_id id,
      sum(json_extract(data_json, '$.after') > json_extract(data_json, '$.before')) ups,
      sum(json_extract(data_json, '$.after') < json_extract(data_json, '$.before')) downs,
      (SELECT json_extract(x.data_json, '$.after') FROM brain_events x WHERE x.run_id = e.run_id AND x.product_id = e.product_id
        AND x.type = 'ADJUST_SAFETY' ORDER BY x.event_id DESC LIMIT 1) final
    FROM brain_events e WHERE run_id = @run AND type = 'ADJUST_SAFETY' GROUP BY product_id ORDER BY ups + downs DESC`)
    .map((s) => ({ ...s, name: name(s.id) }));

  return {
    runId,
    days: D,
    events,
    stockouts: {
      productDays: stockouts.reduce((s, p) => s + p.soldOutDays, 0),
      lostUnits: stockouts.reduce((s, p) => s + p.lostUnits, 0),
      lostRevenueCents: stockouts.reduce((s, p) => s + p.lostRevenueCents, 0),
      products: stockouts,
    },
    lowStock: { events: lowStock.reduce((s, r) => s + r.n, 0), products: lowStock },
    writeoff: {
      units: writeoffByProduct.reduce((s, p) => s + p.units, 0),
      cents: writeoffByProduct.reduce((s, p) => s + p.cents, 0),
      nearExpiryWarnings: counts.NEAR_EXPIRY?.n ?? 0,
      byCategory: writeoffByCategory,
      byProduct: writeoffByProduct,
    },
    slowMovers,
    replenishment: {
      orders: repl.orders, units: repl.units, spendCents: repl.spend, constrainedOrders: repl.constrained,
      unitsCutByCash: repl.unitsCut, byCategory: replenishmentByCategory, daily: replenishmentDaily, constrained: constrainedOrders,
    },
    inventory: {
      openingCents: run.opening_inventory_cost_cents,
      closingCents: inventoryByCategory.reduce((s, c) => s + c.valueCents, 0),
      closingUnits: inventoryByCategory.reduce((s, c) => s + c.units, 0),
      byCategory: inventoryByCategory,
      topProducts: [...products].sort((a, b) => b.closingValueCents - a.closingValueCents).slice(0, 10)
        .map((p) => ({ id: p.id, name: p.name, closingUnits: p.closingUnits, valueCents: p.closingValueCents, coverDays: p.closingCoverDays })),
    },
    cash: {
      openingCents: run.opening_cash_cents, revenueCents: cash.revenue, replenishmentCents: cash.spend,
      closingCents: cash.closing, minCents: cash.minCash, minDay: cash.minDay, lowCashEvents: counts.LOW_CASH?.n ?? 0,
    },
    safety,
    cases: materialCases(db, runId, D, byId, slowMovers, constrainedOrders),
  };
}

function materialCases(db, runId, D, byId, slowMovers, constrainedOrders) {
  const { all, get } = runQuery(db, runId);
  const cases = [];

  for (const e of all(`SELECT e.day, e.product_id id, e.message, json_extract(e.data_json, '$.lostUnits') lost,
        o.order_id, o.approved_qty, o.cost_cents, o.arrival_day,
        (SELECT x.message FROM brain_events x WHERE x.run_id = e.run_id AND x.product_id = e.product_id AND x.day = e.day
           AND x.type = 'ADJUST_SAFETY') adjust
      FROM brain_events e LEFT JOIN orders o ON o.run_id = e.run_id AND o.order_id = e.order_id
      WHERE e.run_id = @run AND e.type = 'SOLD_OUT' ORDER BY lost DESC, e.day LIMIT 4`)) {
    const next = e.arrival_day
      ? get("SELECT received, sold, closing, lost_demand FROM daily_stock WHERE run_id = @run AND product_id = @pid AND day = @day", { pid: e.id, day: e.arrival_day })
      : null;
    cases.push({
      kind: "Sold out",
      day: e.day,
      productId: e.id,
      product: byId[e.id].name,
      condition: e.message,
      action: e.order_id
        ? `Ordered ${e.approved_qty} units (order #${e.order_id}, arrives day ${e.arrival_day})${e.adjust ? `; ${e.adjust}` : ""}`
        : "No order (final day)",
      outcome: next
        ? `Day ${e.arrival_day}: received ${next.received}, sold ${next.sold}, closed with ${next.closing}` +
          (next.lost_demand ? ` — sold out again (${next.lost_demand} lost)` : " — no stockout")
        : "—",
      links: [`day/${e.day}`, `product/${e.id}`],
    });
  }

  for (const p of Object.values(byId).filter((p) => p.writeoffUnits > 0).sort((a, b) => b.writeoffCents - a.writeoffCents).slice(0, 2)) {
    const half = Math.floor(D / 2);
    const h = get(`SELECT
        sum(CASE WHEN day <= ${half} THEN expired END) e1, sum(CASE WHEN day <= ${half} THEN sold END) s1,
        sum(CASE WHEN day > ${half} THEN expired END) e2, sum(CASE WHEN day > ${half} THEN sold END) s2
      FROM daily_stock WHERE run_id = @run AND product_id = @pid`, { pid: p.id });
    const resp = get(`SELECT sum(type = 'SLOW_MOVER') flags, sum(type = 'ADJUST_SAFETY' AND message LIKE '%write-off%') cuts,
        sum(type = 'ADJUST_SAFETY' AND message LIKE '%sold out%') raises
      FROM brain_events WHERE run_id = @run AND product_id = @pid`, { pid: p.id });
    cases.push({
      kind: "Write-off",
      productId: p.id,
      product: p.name,
      condition: `${p.writeoffUnits} units expired ($${(p.writeoffCents / 100).toFixed(2)} at cost), ${p.writeoffRatePct}% of units received for sale`,
      action: resp.flags
        ? `${resp.flags} high write-off flag(s) → safety factor cut ${resp.cuts}×; raised ${resp.raises}× after sell-outs`
        : `No slow-mover response: the 7-day write-off rate never exceeded the threshold, so ordering stayed at the standard order-up-to` +
          (resp.raises ? ` (safety raised ${resp.raises}× after sell-outs)` : ""),
      outcome: `Write-off rate days 1–${half}: ${pct(h.e1, h.e1 + h.s1)}% → days ${half + 1}–${D}: ${pct(h.e2, h.e2 + h.s2)}%`,
      links: [`product/${p.id}`],
    });
  }

  for (const s of slowMovers.filter((s) => s.policy === "ambient").slice(0, 2)) {
    const at = get(`SELECT json_extract(data_json, '$.usable') usable, json_extract(data_json, '$.cover') cover, json_extract(data_json, '$.forecastPerDay') forecastPerDay
      FROM brain_events WHERE run_id = @run AND product_id = @pid AND type = 'SLOW_MOVER' ORDER BY day LIMIT 1`, { pid: s.id });
    const after = get(`SELECT count(*) n, coalesce(sum(approved_qty), 0) q FROM orders WHERE run_id = @run AND product_id = @pid AND day_placed >= @day`, { pid: s.id, day: s.firstDay });
    cases.push({
      kind: "Slow mover",
      day: s.firstDay,
      productId: s.id,
      product: s.name,
      condition: `${at.usable} units = ${at.cover} days of cover at a forecast of ${at.forecastPerDay}/day (selling at ${s.vsPlanPct}% of plan)`,
      action: `Order-up-to cut to 5 days; ${after.n} order(s) (${after.q} units) placed afterwards`,
      outcome: `Day ${D}: ${s.closingUnits} units` + (s.closingCoverDays != null ? `, ${s.closingCoverDays} days of cover` : "") +
        (s.clearedDay ? `; flag cleared day ${s.clearedDay}` : "; still flagged"),
      links: [`day/${s.firstDay}`, `product/${s.id}`],
    });
  }

  for (const o of constrainedOrders.slice(0, 2)) {
    cases.push({
      kind: "Cash constrained",
      day: o.day,
      productId: o.id,
      product: o.name,
      condition: `Wanted ${o.requested_qty} units with $${(o.cash_before_cents / 100).toFixed(2)} cash available`,
      action: `Approved ${o.approved_qty} (order #${o.order_id})`,
      outcome: "See next day's stock",
      links: [`day/${o.day}`, `product/${o.id}`],
    });
  }
  return cases;
}
