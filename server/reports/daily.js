import { runQuery } from "./report.js";
import { CATEGORIES } from "../sim/config.js";

const parse = (rows) => rows.map((r) => ({ ...r, data: JSON.parse(r.data_json), data_json: undefined }));

export function dailyReport(db, runId, day) {
  const { all, get } = runQuery(db, runId);
  const row = get("SELECT * FROM days WHERE run_id = @run AND day = @day", { day });
  if (!row) return null;
  const p = { day };
  const run = get("SELECT days, config_json FROM runs WHERE run_id = @run");
  const lastDay = run.days;
  const missions = JSON.parse(run.config_json).missions;

  return {
    runId,
    day: row,
    lastDay,
    grossProfitCents: row.revenue_cents - row.cogs_cents,
    avgTransactionCents: row.transactions ? Math.round(row.revenue_cents / row.transactions) : 0,
    avgBasketUnits: row.transactions ? Math.round((100 * row.units_sold) / row.transactions) / 100 : 0,
    hourly: all(`SELECT c.hour, count(*) customers, count(t.txn_id) transactions, coalesce(sum(t.total_cents), 0) revenueCents
      FROM customers c LEFT JOIN transactions t ON t.run_id = c.run_id AND t.customer_id = c.customer_id
      WHERE c.run_id = @run AND c.day = @day GROUP BY c.hour ORDER BY c.hour`, p),
    missions: all(`SELECT c.mission, count(*) customers, coalesce(sum(t.total_cents), 0) revenueCents
      FROM customers c LEFT JOIN transactions t ON t.run_id = c.run_id AND t.customer_id = c.customer_id
      WHERE c.run_id = @run AND c.day = @day GROUP BY c.mission ORDER BY customers DESC`, p).map((m) => ({ ...m, label: missions[m.mission]?.label ?? m.mission })),
    products: all(`SELECT s.product_id id, r.name, r.category, r.perishable, s.opening, s.received, s.expired, s.sold, s.closing,
        s.lost_demand, s.sold_out_hour, s.near_expiry_units, coalesce(l.revenue, 0) revenueCents
      FROM daily_stock s JOIN run_products r USING (run_id, product_id)
      LEFT JOIN (SELECT l.product_id, sum(l.line_total_cents) revenue FROM transaction_lines l JOIN transactions t USING (run_id, txn_id)
        WHERE l.run_id = @run AND t.day = @day GROUP BY l.product_id) l ON l.product_id = s.product_id
      WHERE s.run_id = @run AND s.day = @day ORDER BY r.category, r.name`, p),
    events: parse(all(`SELECT e.event_id, e.phase, e.type, e.product_id, r.name product, e.severity, e.message, e.data_json, e.order_id
      FROM brain_events e LEFT JOIN run_products r USING (run_id, product_id)
      WHERE e.run_id = @run AND e.day = @day ORDER BY e.event_id`, p)),
    ordersPlaced: all(`SELECT o.*, r.name FROM orders o JOIN run_products r USING (run_id, product_id)
      WHERE o.run_id = @run AND o.day_placed = @day ORDER BY o.order_id`, p),
    ordersReceived: all(`SELECT o.order_id, o.day_placed, o.product_id, r.name, o.approved_qty, o.cost_cents
      FROM orders o JOIN run_products r USING (run_id, product_id)
      WHERE o.run_id = @run AND o.arrival_day = @day AND o.approved_qty > 0 ORDER BY o.order_id`, p),
    cashLedger: all("SELECT seq, type, amount_cents, balance_after_cents, ref FROM cash_ledger WHERE run_id = @run AND day = @day ORDER BY seq", p),
  };
}

export function productLedger(db, runId, productId) {
  const { all, get } = runQuery(db, runId);
  const p = { pid: productId };
  const product = get("SELECT * FROM run_products WHERE run_id = @run AND product_id = @pid", p);
  if (!product) return null;
  return {
    runId,
    product: { ...product, perishable: !!product.perishable, categoryLabel: CATEGORIES[product.category] },
    days: all(`SELECT s.day, d.weekday, d.weather, s.opening, s.received, s.expired, s.sold, s.closing, s.lost_demand,
        s.sold_out_hour, s.near_expiry_units, coalesce(l.revenue, 0) revenueCents
      FROM daily_stock s JOIN days d USING (run_id, day)
      LEFT JOIN (SELECT t.day, sum(l.line_total_cents) revenue FROM transaction_lines l JOIN transactions t USING (run_id, txn_id)
        WHERE l.run_id = @run AND l.product_id = @pid GROUP BY t.day) l ON l.day = s.day
      WHERE s.run_id = @run AND s.product_id = @pid ORDER BY s.day`, p),
    lots: all(`SELECT l.lot_id, l.source, l.order_id, l.received_day, l.expiry_day, l.qty_received,
        -coalesce(sum(CASE WHEN m.type = 'SALE' THEN m.qty END), 0) sold,
        -coalesce(sum(CASE WHEN m.type = 'EXPIRY' THEN m.qty END), 0) expired,
        coalesce(sum(m.qty), 0) remaining
      FROM lots l LEFT JOIN inventory_movements m USING (run_id, lot_id)
      WHERE l.run_id = @run AND l.product_id = @pid GROUP BY l.lot_id ORDER BY l.lot_id`, p),
    orders: all("SELECT * FROM orders WHERE run_id = @run AND product_id = @pid ORDER BY order_id", p),
    events: parse(all(`SELECT event_id, day, phase, type, severity, message, data_json, order_id FROM brain_events
      WHERE run_id = @run AND product_id = @pid ORDER BY event_id`, p)),
  };
}

export function transactionList(db, runId, { day, product, limit = 100, offset = 0 } = {}) {
  const { all, get } = runQuery(db, runId);
  const where = ["t.run_id = @run"];
  const p = { limit: Math.min(Math.max(1, limit), 500), offset: Math.max(0, offset) };
  if (day != null) {
    where.push("t.day = @day");
    p.day = day;
  }
  if (product) {
    where.push("EXISTS (SELECT 1 FROM transaction_lines x WHERE x.run_id = t.run_id AND x.txn_id = t.txn_id AND x.product_id = @pid)");
    p.pid = product;
  }
  const filter = where.join(" AND ");
  const total = get(`SELECT count(*) n, coalesce(sum(t.total_cents), 0) cents FROM transactions t WHERE ${filter}`, p);
  const txns = all(`SELECT t.* FROM transactions t WHERE ${filter} ORDER BY t.txn_id LIMIT @limit OFFSET @offset`, p);
  if (txns.length) {
    const lines = all(`SELECT l.txn_id, l.line_no, l.product_id, r.name, l.qty, l.retail_cost, l.line_total_cents
      FROM transaction_lines l JOIN run_products r USING (run_id, product_id)
      WHERE l.run_id = @run AND l.txn_id BETWEEN @lo AND @hi ORDER BY l.txn_id, l.line_no`, { lo: txns[0].txn_id, hi: txns.at(-1).txn_id });
    const byTxn = Map.groupBy(lines, (l) => l.txn_id);
    for (const t of txns) t.lines = byTxn.get(t.txn_id) ?? [];
  }
  return { runId, total: total.n, totalCents: total.cents, limit: p.limit, offset: p.offset, transactions: txns };
}
