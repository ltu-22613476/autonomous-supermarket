import crypto from "node:crypto";

const MAX_FAILURES = 20;

export function assurance(db, runId) {
  const run = db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
  if (!run) return null;
  const all = (sql) => db.prepare(sql).all({ run: runId });
  const get = (sql) => db.prepare(sql).get({ run: runId });
  const last = run.days;

  const checks = [];
  const check = (id, area, name, rule, expected, actual, failures) =>
    checks.push({
      id, area, name, rule, expected, actual,
      status: failures.length ? "FAIL" : "PASS",
      failureCount: failures.length,
      failures: failures.slice(0, MAX_FAILURES),
    });

  const sha = crypto.createHash("sha256").update(run.config_json).digest("hex");
  check(1, "completeness", "Run completed and configuration unchanged",
    "status = completed and sha256(config_json) = config_sha256 recorded at start",
    run.config_sha256.slice(0, 16) + "…", sha.slice(0, 16) + "…",
    [
      ...(run.status === "completed" ? [] : [{ problem: `status is ${run.status}` }]),
      ...(sha === run.config_sha256 ? [] : [{ problem: "config checksum mismatch" }]),
    ]);

  const dayInfo = get("SELECT count(*) n, min(day) lo, max(day) hi, count(DISTINCT day) d FROM days WHERE run_id = @run");
  check(2, "completeness", `${last}/${last} days retained`, `days 1..${last} each present exactly once`,
    `${last} days`, `${dayInfo.d} days (${dayInfo.lo}–${dayInfo.hi})`,
    dayInfo.n === last && dayInfo.d === last && dayInfo.lo === 1 && dayInfo.hi === last ? [] : [{ problem: "missing or duplicate day rows" }]);

  const inv = get(`SELECT
      sum(CASE WHEN type = 'OPENING' THEN qty ELSE 0 END) opening,
      sum(CASE WHEN type = 'RECEIPT' THEN qty ELSE 0 END) received,
      -sum(CASE WHEN type = 'SALE' THEN qty ELSE 0 END) sold,
      -sum(CASE WHEN type = 'EXPIRY' THEN qty ELSE 0 END) expired
    FROM inventory_movements WHERE run_id = @run`);
  const closingStock = get(`SELECT sum(closing) n FROM daily_stock WHERE run_id = @run AND day = ${last}`).n;
  check(3, "inventory", "Opening + received − sold − expired = closing stock",
    "movement ledger per product vs recorded day-" + last + " closing stock",
    `${inv.opening} + ${inv.received} − ${inv.sold} − ${inv.expired} = ${inv.opening + inv.received - inv.sold - inv.expired}`,
    `${closingStock}`,
    all(`SELECT s.product_id, m.ledger, s.closing FROM daily_stock s
      JOIN (SELECT product_id, sum(qty) ledger FROM inventory_movements WHERE run_id = @run GROUP BY product_id) m USING (product_id)
      WHERE s.run_id = @run AND s.day = ${last} AND s.closing <> m.ledger`));

  check(4, "inventory", "Daily stock rows agree with the ledger and chain day to day",
    "each product-day: opening + received − expired − sold = closing; closing(d) = opening(d+1); sold/expired/received = movements",
    "0 mismatches", "",
    all(`SELECT s.day, s.product_id, s.opening, s.received, s.expired, s.sold, s.closing,
        coalesce(m.sold, 0) ledger_sold, coalesce(m.expired, 0) ledger_expired, coalesce(m.received, 0) ledger_received,
        p.closing prev_closing, coalesce(o.qty, 0) ledger_opening
      FROM daily_stock s
      LEFT JOIN (SELECT day, product_id,
          -sum(CASE WHEN type = 'SALE' THEN qty ELSE 0 END) sold,
          -sum(CASE WHEN type = 'EXPIRY' THEN qty ELSE 0 END) expired,
          sum(CASE WHEN type = 'RECEIPT' THEN qty ELSE 0 END) received
        FROM inventory_movements WHERE run_id = @run GROUP BY day, product_id) m USING (day, product_id)
      LEFT JOIN daily_stock p ON p.run_id = s.run_id AND p.product_id = s.product_id AND p.day = s.day - 1
      LEFT JOIN (SELECT product_id, sum(qty) qty FROM inventory_movements WHERE run_id = @run AND type = 'OPENING' GROUP BY product_id) o
        ON s.day = 1 AND o.product_id = s.product_id
      WHERE s.run_id = @run AND (
        s.closing <> s.opening + s.received - s.expired - s.sold
        OR s.sold <> coalesce(m.sold, 0) OR s.expired <> coalesce(m.expired, 0) OR s.received <> coalesce(m.received, 0)
        OR (s.day > 1 AND s.opening <> p.closing) OR (s.day = 1 AND s.opening <> coalesce(o.qty, 0)))`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} mismatches`;

  check(5, "inventory", "Every unit sold is backed by a stock movement",
    "per transaction and product: Σ sale-line qty = −Σ SALE movements referencing that transaction",
    `${inv.sold} units`, `${get("SELECT sum(qty) n FROM transaction_lines WHERE run_id = @run").n} units on sale lines`,
    all(`SELECT txn_id, product_id, sum(line_qty) line_qty, sum(moved) moved FROM (
        SELECT txn_id, product_id, qty line_qty, 0 moved FROM transaction_lines WHERE run_id = @run
        UNION ALL
        SELECT CAST(ref AS INTEGER), product_id, 0, -qty FROM inventory_movements WHERE run_id = @run AND type = 'SALE')
      GROUP BY txn_id, product_id HAVING sum(line_qty) <> sum(moved)`));

  check(6, "inventory", "No negative stock or overselling",
    "running balance of every stock lot never falls below zero",
    "0 lots below zero", "",
    all(`SELECT lot_id, product_id, day, seq, balance FROM (
        SELECT lot_id, product_id, day, seq, sum(qty) OVER (PARTITION BY lot_id ORDER BY seq) balance
        FROM inventory_movements WHERE run_id = @run) WHERE balance < 0`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} lots below zero`;

  check(7, "inventory", "No expired product sold",
    "every SALE comes from a lot whose expiry day is later than the sale day; expired lots are removed on their expiry day",
    "0 expired sales", "",
    all(`SELECT m.day, m.product_id, m.lot_id, l.expiry_day, m.type FROM inventory_movements m JOIN lots l USING (run_id, lot_id)
      WHERE m.run_id = @run AND l.expiry_day IS NOT NULL
        AND ((m.type = 'SALE' AND m.day >= l.expiry_day) OR (m.type = 'EXPIRY' AND m.day <> l.expiry_day))`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} expired sales`;

  check(8, "revenue", "Each transaction total = sum of its lines, at catalogue prices",
    "transactions.total = Σ line totals; every line uses the run's frozen unit price and cost",
    "0 mismatches", "",
    all(`SELECT t.txn_id, t.total_cents, l.s lines_total, NULL product_id FROM transactions t
        JOIN (SELECT txn_id, sum(line_total_cents) s FROM transaction_lines WHERE run_id = @run GROUP BY txn_id) l USING (txn_id)
        WHERE t.run_id = @run AND t.total_cents <> l.s
      UNION ALL
      SELECT l.txn_id, NULL, NULL, l.product_id FROM transaction_lines l JOIN run_products p USING (run_id, product_id)
        WHERE l.run_id = @run AND (l.retail_cost <> p.retail_cost OR l.wholesale_cost <> p.wholesale_cost)`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} mismatches`;

  const rev = get(`SELECT (SELECT sum(revenue_cents) FROM days WHERE run_id = @run) days,
    (SELECT sum(total_cents) FROM transactions WHERE run_id = @run) txns,
    (SELECT sum(cogs_cents) FROM days WHERE run_id = @run) cogs,
    (SELECT sum(qty * wholesale_cost) FROM transaction_lines WHERE run_id = @run) line_cogs`);
  const dailyRev = all(`SELECT d.day, d.revenue_cents recorded, coalesce(t.s, 0) from_transactions FROM days d
    LEFT JOIN (SELECT day, sum(total_cents) s FROM transactions WHERE run_id = @run GROUP BY day) t USING (day)
    WHERE d.run_id = @run AND d.revenue_cents <> coalesce(t.s, 0)`);
  check(9, "revenue", "Daily revenue = Σ transactions; 60-day revenue = Σ daily revenue",
    "each day's recorded revenue vs its transactions, and the period total vs the daily figures",
    `Σ transactions ${rev.txns}`, `Σ daily revenue ${rev.days}`,
    [...dailyRev, ...(rev.days === rev.txns ? [] : [{ problem: "period total differs" }])]);

  check(10, "revenue", "COGS = Σ units × unit cost; gross profit = revenue − COGS",
    "each day's recorded COGS vs its sale lines",
    `Σ line cost ${rev.line_cogs}`, `Σ daily COGS ${rev.cogs}`,
    all(`SELECT d.day, d.cogs_cents recorded, coalesce(x.c, 0) from_lines FROM days d
      LEFT JOIN (SELECT t.day, sum(l.qty * l.wholesale_cost) c FROM transaction_lines l JOIN transactions t USING (run_id, txn_id)
        WHERE l.run_id = @run GROUP BY t.day) x USING (day)
      WHERE d.run_id = @run AND d.cogs_cents <> coalesce(x.c, 0)`));

  check(11, "cash", "Replenishment never exceeds the cash available",
    "every order: cost ≤ cash before the order; cash never below zero",
    "0 violations", "",
    all(`SELECT 'order' kind, order_id ref, day_placed day, cost_cents, cash_before_cents FROM orders
        WHERE run_id = @run AND (cost_cents > cash_before_cents OR cash_after_cents < 0)
      UNION ALL SELECT 'day', day, day, NULL, closing_cash_cents FROM days WHERE run_id = @run AND closing_cash_cents < 0
      UNION ALL SELECT 'ledger', seq, day, amount_cents, balance_after_cents FROM cash_ledger WHERE run_id = @run AND balance_after_cents < 0`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} violations`;

  const cash = get(`SELECT sum(revenue_cents) rev, sum(replenishment_spend_cents) spend,
    (SELECT closing_cash_cents FROM days WHERE run_id = @run AND day = ${last}) closing,
    (SELECT sum(cost_cents) FROM orders WHERE run_id = @run) order_cost
    FROM days WHERE run_id = @run`);
  const expectedCash = run.opening_cash_cents + cash.rev - cash.order_cost;
  check(12, "cash", "Closing cash = opening cash + sales revenue − replenishment spending",
    "period identity from transactions and orders, daily continuity, and the cash ledger's running balance",
    `${run.opening_cash_cents} + ${cash.rev} − ${cash.order_cost} = ${expectedCash}`, `${cash.closing}`,
    [
      ...(expectedCash === cash.closing ? [] : [{ problem: "period identity fails" }]),
      ...all(`SELECT a.day, a.opening_cash_cents, b.closing_cash_cents prev_closing FROM days a
          JOIN days b ON b.run_id = a.run_id AND b.day = a.day - 1
          WHERE a.run_id = @run AND a.opening_cash_cents <> b.closing_cash_cents`),
      ...all(`SELECT d.day, d.replenishment_spend_cents recorded, coalesce(o.s, 0) from_orders FROM days d
          LEFT JOIN (SELECT day_placed day, sum(cost_cents) s FROM orders WHERE run_id = @run GROUP BY day_placed) o USING (day)
          WHERE d.run_id = @run AND d.replenishment_spend_cents <> coalesce(o.s, 0)`),
      ...all(`SELECT seq, day, balance_after_cents, running FROM (
          SELECT seq, day, balance_after_cents, sum(amount_cents) OVER (ORDER BY seq) running
          FROM cash_ledger WHERE run_id = @run) WHERE running <> balance_after_cents`),
      ...all(`SELECT d.day, d.revenue_cents, coalesce(c.s, 0) ledger_sales FROM days d
          LEFT JOIN (SELECT day, sum(amount_cents) s FROM cash_ledger WHERE run_id = @run AND type = 'SALES' GROUP BY day) c USING (day)
          WHERE d.run_id = @run AND d.revenue_cents <> coalesce(c.s, 0)`),
    ]);

  check(13, "cash", "Orders arrive the next morning; none placed after the last day",
    "received stock on day d = approved quantity ordered on day d−1; every order lot matches its order",
    "0 mismatches", "",
    all(`SELECT 'receipt' kind, s.day, s.product_id, s.received, coalesce(o.q, 0) ordered FROM daily_stock s
        LEFT JOIN (SELECT arrival_day day, product_id, sum(approved_qty) q FROM orders WHERE run_id = @run GROUP BY arrival_day, product_id) o
          USING (day, product_id)
        WHERE s.run_id = @run AND s.received <> coalesce(o.q, 0)
      UNION ALL SELECT 'late order', day_placed, product_id, approved_qty, NULL FROM orders WHERE run_id = @run AND day_placed >= ${last}
      UNION ALL SELECT 'lot', l.received_day, l.product_id, l.qty_received, o.approved_qty FROM lots l JOIN orders o USING (run_id, order_id)
        WHERE l.run_id = @run AND (l.received_day <> o.arrival_day OR l.qty_received <> o.approved_qty OR l.product_id <> o.product_id)`));
  checks.at(-1).actual = `${checks.at(-1).failureCount} mismatches`;

  const invValue = get(`SELECT sum(s.closing * p.wholesale_cost) v FROM daily_stock s JOIN run_products p USING (run_id, product_id)
    WHERE s.run_id = @run AND s.day = ${last}`).v;
  check(14, "inventory", "Closing inventory value = Σ closing units × unit cost",
    "each day's recorded closing inventory value vs its product stock rows",
    `${invValue}`, `${get(`SELECT closing_inventory_cents v FROM days WHERE run_id = @run AND day = ${last}`).v}`,
    all(`SELECT d.day, d.closing_inventory_cents recorded, x.v from_stock, d.closing_stock_units, x.u FROM days d
      JOIN (SELECT s.day, sum(s.closing * p.wholesale_cost) v, sum(s.closing) u FROM daily_stock s JOIN run_products p USING (run_id, product_id)
        WHERE s.run_id = @run GROUP BY s.day) x USING (day)
      WHERE d.run_id = @run AND (d.closing_inventory_cents <> x.v OR d.closing_stock_units <> x.u)`));

  const opening = get(`SELECT sum(m.qty * p.wholesale_cost) cost, sum(m.qty) units,
      (SELECT sum(initial_qty) FROM run_products WHERE run_id = @run) planned
    FROM inventory_movements m JOIN run_products p USING (run_id, product_id) WHERE m.run_id = @run AND m.type = 'OPENING'`);
  check(15, "inventory", "Opening inventory within the A$40,000 budget and not paid from cash",
    "Σ opening units × unit cost ≤ budget; opening units = catalogue initial quantities; Day 1 opens with the full operating cash",
    `≤ ${run.inventory_budget_cents}`, `${opening.cost}`,
    [
      ...(opening.cost <= run.inventory_budget_cents ? [] : [{ problem: "over budget" }]),
      ...(opening.cost === run.opening_inventory_cost_cents ? [] : [{ problem: "recorded opening cost differs from ledger" }]),
      ...(opening.units === opening.planned ? [] : [{ problem: "opening units differ from catalogue" }]),
      ...(get("SELECT opening_cash_cents c FROM days WHERE run_id = @run AND day = 1").c === run.opening_cash_cents ? [] : [{ problem: "Day 1 cash differs" }]),
    ]);

  const attempts = [
    ["UPDATE transactions SET total_cents = total_cents + 1 WHERE run_id = @run", "edit a transaction"],
    ["DELETE FROM inventory_movements WHERE run_id = @run", "delete stock movements"],
    ["UPDATE runs SET config_json = config_json || ' ' WHERE run_id = @run", "change the frozen configuration"],
    [`INSERT INTO days SELECT run_id, ${last + 1}, date, weekday, is_weekend, weather, event, opening_cash_cents, revenue_cents,
       cogs_cents, replenishment_spend_cents, closing_cash_cents, customers, transactions, units_sold, lost_units, writeoff_units,
       writeoff_cents, closing_stock_units, closing_inventory_cents FROM days WHERE run_id = @run AND day = ${last}`, "append a day to a completed run"],
  ];
  const allowed = [];
  for (const [sql, what] of attempts) {
    db.exec("SAVEPOINT assurance_guard");
    try {
      db.prepare(sql).run({ run: runId });
      allowed.push({ problem: `database allowed: ${what}` });
    } catch {
    } finally {
      db.exec("ROLLBACK TO assurance_guard; RELEASE assurance_guard");
    }
  }
  check(16, "completeness", "Completed history cannot be edited",
    "attempts to edit, delete, re-configure or extend the run are made inside a savepoint and must be refused by the database",
    `${attempts.length} attempts refused`, `${attempts.length - allowed.length} refused`, allowed);

  const counts = get(`SELECT
    (SELECT count(*) FROM customers WHERE run_id = @run) customers,
    (SELECT count(*) FROM transactions WHERE run_id = @run) transactions,
    (SELECT count(*) FROM transaction_lines WHERE run_id = @run) transactionLines,
    (SELECT count(*) FROM inventory_movements WHERE run_id = @run) inventoryMovements,
    (SELECT count(*) FROM lots WHERE run_id = @run) lots,
    (SELECT count(*) FROM daily_stock WHERE run_id = @run) dailyStockRows,
    (SELECT count(*) FROM orders WHERE run_id = @run) replenishmentOrders,
    (SELECT count(*) FROM cash_ledger WHERE run_id = @run) cashLedgerEntries,
    (SELECT count(*) FROM brain_events WHERE run_id = @run) storeBrainEvents`);

  const business = get(`SELECT
    (SELECT count(*) FROM daily_stock WHERE run_id = @run AND (closing = 0 OR lost_demand > 0)) stockoutProductDays,
    (SELECT sum(lost_demand) FROM daily_stock WHERE run_id = @run) lostUnits,
    (SELECT sum(writeoff_units) FROM days WHERE run_id = @run) writeoffUnits,
    (SELECT sum(writeoff_cents) FROM days WHERE run_id = @run) writeoffCents,
    (SELECT count(DISTINCT product_id) FROM brain_events WHERE run_id = @run AND type = 'SLOW_MOVER') slowMoverProducts,
    (SELECT count(*) FROM brain_events WHERE run_id = @run AND type = 'LOW_CASH') lowCashEvents,
    (SELECT count(*) FROM orders WHERE run_id = @run AND constrained = 1) cashConstrainedOrders`);

  const failed = checks.filter((c) => c.status === "FAIL");
  return {
    runId,
    status: run.status,
    overall: failed.length ? "FAIL" : "PASS",
    summary: `${checks.length - failed.length}/${checks.length} checks passed`,
    days: { retained: dayInfo.d, expected: last },
    counts,
    checks,
    exceptions: failed.map((c) => ({ id: c.id, name: c.name, failureCount: c.failureCount })),
    business,
  };
}
