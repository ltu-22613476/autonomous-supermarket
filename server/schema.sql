CREATE TABLE IF NOT EXISTS runs (
  run_id                        TEXT PRIMARY KEY,
  created_at                    TEXT NOT NULL,
  completed_at                  TEXT,
  status                        TEXT NOT NULL CHECK (status IN ('running', 'completed')),
  seed                          INTEGER NOT NULL,
  model_version                 TEXT NOT NULL,
  config_json                   TEXT NOT NULL,
  config_sha256                 TEXT NOT NULL,
  days                          INTEGER NOT NULL CHECK (days > 0),
  inventory_budget_cents        INTEGER NOT NULL,
  opening_inventory_cost_cents  INTEGER NOT NULL,
  opening_cash_cents            INTEGER NOT NULL,
  duration_ms                   INTEGER,
  CHECK (opening_inventory_cost_cents <= inventory_budget_cents),
  CHECK (status = 'running' OR completed_at IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS run_products (
  run_id              TEXT NOT NULL REFERENCES runs (run_id),
  product_id          TEXT NOT NULL,
  name                TEXT NOT NULL,
  category            TEXT NOT NULL,
  wholesale_cost      INTEGER NOT NULL CHECK (wholesale_cost > 0),
  retail_cost         INTEGER NOT NULL CHECK (retail_cost > wholesale_cost),
  initial_qty         INTEGER NOT NULL CHECK (initial_qty >= 0),
  perishable          INTEGER NOT NULL CHECK (perishable IN (0, 1)),
  shelf_life_days     INTEGER CHECK (shelf_life_days >= 1),
  popularity          REAL NOT NULL CHECK (popularity > 0),
  case_qty            INTEGER NOT NULL CHECK (case_qty >= 1),
  policy_class        TEXT NOT NULL CHECK (policy_class IN ('shortLife', 'chilled', 'ambient')),
  velocity_class      TEXT NOT NULL CHECK (velocity_class IN ('A', 'B', 'C')),
  planned_daily_units REAL NOT NULL,
  demand_factor       REAL NOT NULL CHECK (demand_factor > 0),
  PRIMARY KEY (run_id, product_id),
  CHECK ((perishable = 1) = (shelf_life_days IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS days (
  run_id                         TEXT NOT NULL REFERENCES runs (run_id),
  day                            INTEGER NOT NULL CHECK (day >= 1),
  date                           TEXT NOT NULL,
  weekday                        TEXT NOT NULL,
  is_weekend                     INTEGER NOT NULL CHECK (is_weekend IN (0, 1)),
  weather                        TEXT NOT NULL CHECK (weather IN ('dry', 'wet')),
  event                          TEXT,
  opening_cash_cents             INTEGER NOT NULL,
  revenue_cents                  INTEGER NOT NULL CHECK (revenue_cents >= 0),
  cogs_cents                     INTEGER NOT NULL CHECK (cogs_cents >= 0),
  replenishment_spend_cents      INTEGER NOT NULL CHECK (replenishment_spend_cents >= 0),
  closing_cash_cents             INTEGER NOT NULL CHECK (closing_cash_cents >= 0),
  customers                      INTEGER NOT NULL,
  transactions                   INTEGER NOT NULL CHECK (transactions <= customers),
  units_sold                     INTEGER NOT NULL,
  lost_units                     INTEGER NOT NULL,
  writeoff_units                 INTEGER NOT NULL,
  writeoff_cents                 INTEGER NOT NULL,
  closing_stock_units            INTEGER NOT NULL CHECK (closing_stock_units >= 0),
  closing_inventory_cents        INTEGER NOT NULL CHECK (closing_inventory_cents >= 0),
  PRIMARY KEY (run_id, day),
  CHECK (closing_cash_cents = opening_cash_cents + revenue_cents - replenishment_spend_cents)
);

CREATE TABLE IF NOT EXISTS customers (
  run_id       TEXT NOT NULL REFERENCES runs (run_id),
  customer_id  INTEGER NOT NULL,
  day          INTEGER NOT NULL,
  hour         INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  mission      TEXT NOT NULL,
  purchased    INTEGER NOT NULL CHECK (purchased IN (0, 1)),
  PRIMARY KEY (run_id, customer_id)
);

CREATE TABLE IF NOT EXISTS transactions (
  run_id       TEXT NOT NULL,
  txn_id       INTEGER NOT NULL,
  day          INTEGER NOT NULL,
  hour         INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  customer_id  INTEGER NOT NULL,
  mission      TEXT NOT NULL,
  items        INTEGER NOT NULL CHECK (items > 0),
  total_cents  INTEGER NOT NULL CHECK (total_cents > 0),
  PRIMARY KEY (run_id, txn_id),
  FOREIGN KEY (run_id, customer_id) REFERENCES customers (run_id, customer_id)
);

CREATE TABLE IF NOT EXISTS transaction_lines (
  run_id            TEXT NOT NULL,
  txn_id            INTEGER NOT NULL,
  line_no           INTEGER NOT NULL,
  product_id        TEXT NOT NULL,
  qty               INTEGER NOT NULL CHECK (qty > 0),
  retail_cost       INTEGER NOT NULL,
  wholesale_cost    INTEGER NOT NULL,
  line_total_cents  INTEGER NOT NULL,
  PRIMARY KEY (run_id, txn_id, line_no),
  FOREIGN KEY (run_id, txn_id) REFERENCES transactions (run_id, txn_id),
  FOREIGN KEY (run_id, product_id) REFERENCES run_products (run_id, product_id),
  CHECK (line_total_cents = qty * retail_cost)
);

CREATE TABLE IF NOT EXISTS lots (
  run_id        TEXT NOT NULL,
  lot_id        INTEGER NOT NULL,
  product_id    TEXT NOT NULL,
  source        TEXT NOT NULL CHECK (source IN ('OPENING', 'ORDER')),
  received_day  INTEGER NOT NULL CHECK (received_day >= 1),
  expiry_day    INTEGER,
  qty_received  INTEGER NOT NULL CHECK (qty_received > 0),
  order_id      INTEGER,
  PRIMARY KEY (run_id, lot_id),
  FOREIGN KEY (run_id, product_id) REFERENCES run_products (run_id, product_id),
  FOREIGN KEY (run_id, order_id) REFERENCES orders (run_id, order_id),
  CHECK (expiry_day IS NULL OR expiry_day > received_day),
  CHECK ((source = 'ORDER') = (order_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  run_id      TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  day         INTEGER NOT NULL,
  product_id  TEXT NOT NULL,
  lot_id      INTEGER NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('OPENING', 'RECEIPT', 'SALE', 'EXPIRY')),
  qty         INTEGER NOT NULL,
  ref         TEXT,
  PRIMARY KEY (run_id, seq),
  FOREIGN KEY (run_id, lot_id) REFERENCES lots (run_id, lot_id),
  FOREIGN KEY (run_id, product_id) REFERENCES run_products (run_id, product_id),
  CHECK ((type IN ('OPENING', 'RECEIPT') AND qty > 0) OR (type IN ('SALE', 'EXPIRY') AND qty < 0))
);

CREATE TABLE IF NOT EXISTS daily_stock (
  run_id             TEXT NOT NULL,
  day                INTEGER NOT NULL,
  product_id         TEXT NOT NULL,
  opening            INTEGER NOT NULL CHECK (opening >= 0),
  received           INTEGER NOT NULL CHECK (received >= 0),
  expired            INTEGER NOT NULL CHECK (expired >= 0),
  sold               INTEGER NOT NULL CHECK (sold >= 0),
  closing            INTEGER NOT NULL CHECK (closing >= 0),
  lost_demand        INTEGER NOT NULL CHECK (lost_demand >= 0),
  sold_out_hour      INTEGER,
  near_expiry_units  INTEGER NOT NULL CHECK (near_expiry_units >= 0),
  PRIMARY KEY (run_id, day, product_id),
  FOREIGN KEY (run_id, product_id) REFERENCES run_products (run_id, product_id),
  CHECK (closing = opening + received - expired - sold)
);

CREATE TABLE IF NOT EXISTS orders (
  run_id             TEXT NOT NULL,
  order_id           INTEGER NOT NULL,
  day_placed         INTEGER NOT NULL,
  arrival_day        INTEGER NOT NULL,
  product_id         TEXT NOT NULL,
  requested_qty      INTEGER NOT NULL CHECK (requested_qty > 0),
  approved_qty       INTEGER NOT NULL CHECK (approved_qty >= 0),
  wholesale_cost     INTEGER NOT NULL,
  cost_cents         INTEGER NOT NULL,
  cash_before_cents  INTEGER NOT NULL,
  cash_after_cents   INTEGER NOT NULL CHECK (cash_after_cents >= 0),
  reason             TEXT NOT NULL,
  constrained        INTEGER NOT NULL CHECK (constrained IN (0, 1)),
  PRIMARY KEY (run_id, order_id),
  FOREIGN KEY (run_id, product_id) REFERENCES run_products (run_id, product_id),
  CHECK (arrival_day = day_placed + 1),
  CHECK (approved_qty <= requested_qty),
  CHECK (cost_cents = approved_qty * wholesale_cost),
  CHECK (cash_after_cents = cash_before_cents - cost_cents),
  CHECK (constrained = (approved_qty < requested_qty))
);

CREATE TABLE IF NOT EXISTS cash_ledger (
  run_id               TEXT NOT NULL REFERENCES runs (run_id),
  seq                  INTEGER NOT NULL,
  day                  INTEGER NOT NULL,
  type                 TEXT NOT NULL CHECK (type IN ('OPENING', 'SALES', 'ORDER')),
  amount_cents         INTEGER NOT NULL,
  balance_after_cents  INTEGER NOT NULL CHECK (balance_after_cents >= 0),
  ref                  TEXT,
  PRIMARY KEY (run_id, seq),
  CHECK ((type = 'ORDER' AND amount_cents <= 0) OR (type <> 'ORDER' AND amount_cents >= 0))
);

CREATE TABLE IF NOT EXISTS brain_events (
  run_id      TEXT NOT NULL REFERENCES runs (run_id),
  event_id    INTEGER NOT NULL,
  day         INTEGER NOT NULL,
  phase       TEXT NOT NULL CHECK (phase IN ('OPEN', 'CLOSE')),
  type        TEXT NOT NULL,
  product_id  TEXT,
  severity    TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  message     TEXT NOT NULL,
  data_json   TEXT NOT NULL,
  order_id    INTEGER,
  PRIMARY KEY (run_id, event_id),
  FOREIGN KEY (run_id, order_id) REFERENCES orders (run_id, order_id)
);

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS customers_day        ON customers (run_id, day);
CREATE INDEX IF NOT EXISTS transactions_day     ON transactions (run_id, day);
CREATE INDEX IF NOT EXISTS transactions_customer ON transactions (run_id, customer_id);
CREATE INDEX IF NOT EXISTS lines_product        ON transaction_lines (run_id, product_id);
CREATE INDEX IF NOT EXISTS lots_product         ON lots (run_id, product_id);
CREATE INDEX IF NOT EXISTS movements_product    ON inventory_movements (run_id, product_id, day);
CREATE INDEX IF NOT EXISTS movements_day        ON inventory_movements (run_id, day);
CREATE INDEX IF NOT EXISTS movements_lot        ON inventory_movements (run_id, lot_id);
CREATE INDEX IF NOT EXISTS daily_stock_product  ON daily_stock (run_id, product_id, day);
CREATE INDEX IF NOT EXISTS orders_day           ON orders (run_id, day_placed);
CREATE INDEX IF NOT EXISTS orders_product       ON orders (run_id, product_id);
CREATE INDEX IF NOT EXISTS events_day           ON brain_events (run_id, day);
CREATE INDEX IF NOT EXISTS events_type          ON brain_events (run_id, type);
CREATE INDEX IF NOT EXISTS events_product       ON brain_events (run_id, product_id);
