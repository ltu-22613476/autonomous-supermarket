# Autonomous Supermarket — Simulation, Store Brain and Commercial Assurance

CSE3CWA / CSE5006 · Assignment 4

This is a full-stack web application. It sets up a small, unstaffed IGA-style supermarket near Swanston Street and Melbourne Town Hall, runs it for **60 simulated days**, and reports the result to a remote manager. A rule-based **Store Brain** runs the store: it detects low stock, sell-outs, expiry and slow movers, and replenishes within the cash available. Every sale, stock movement, order, cash movement and Store Brain decision is stored in SQLite as append-only history. The website presents the Model Declaration, the 60-Day Commercial Report (four client acceptance parts), a Daily Report for every day, and a Commercial Assurance view that reconciles the report against the stored history.

> Fictional educational scenario. It is not affiliated with IGA and is not based on IGA data.

**Submitted Run: `RUN-20261014-193008`** (seed 1952571080, model 1.1.0). It is stored in `data/supermarket.db` and opens automatically.

| Layer | Technology |
|---|---|
| Frontend | React 19 (Vite 8), hand-written SVG charts, hash routing |
| Backend | Node.js + Express 5 |
| Storage | SQLite via better-sqlite3 13 (`data/supermarket.db`) |
| Tests | Node's built-in test runner (`node:test`) |

---

## 1. Install and run

**Requires Node.js 22 or newer** (22 or 24 LTS). No environment variables, accounts or internet services are needed after `npm install`.

```bash
npm install
npm start
```

Then open **http://localhost:3000**. The app opens the Submitted Run.

- `npm install` installs the server and, through `postinstall`, the React client.
- `npm start` builds the client, then starts Express. Express serves both the API and the website on one port.
- Optional: `PORT=4000 npm start` changes the port. `DB_FILE=path/to/other.db` uses a different database.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | 15 tests: schema guards, a full 60-day run passing all 16 assurance checks, tamper detection, the cash constraint under pressure, report consistency |
| `npm run new-run` | Creates a new 60-day run from the command line (`-- --seed 42` for a reproducible one) and prints its assurance result |
| `npm run submit -- <RUN-ID>` | Marks a completed run that passes assurance as the Submitted Run |
| `npm run catalogue` | Validates the product catalogue (budget, prices, shelf lives) and prints expected economics |
| `npm run calibrate` | Runs a throwaway simulation in memory and prints a 60-day summary (model tuning) |
| `npm run dev` + `npm run dev:client` | Development: API on :3000 with auto-restart, Vite on :5174 (forwards `/api` to :3000) |

## 2. Database, Submitted Run and new runs

- **Where:** `data/supermarket.db`, a single SQLite file shipped with the project. It contains only the Submitted Run.
- **How the Submitted Run is loaded:** the run ID is stored in the `meta` table (`submitted_run_id`). Opening `http://localhost:3000` redirects to that run, and every page shows its Run ID with a **★ Submitted Run** badge.
- **To create a new run** (to test the simulation), use either:
  - the **Runs** page (`#/runs`): click **Start new run**, with an optional seed. A run takes about 1–2 seconds.
  - `npm run new-run`, or `POST /api/runs` with an optional `{"seed": 123}`.

  New runs are stored separately as *verification runs* and never change the Submitted Run. Because the model is stochastic, a new run gives different (but similar) results.

## 3. Architecture and data flow

```
server/seed/products.json + server/sim/config.js
        │  (POST /api/runs, npm run new-run, or the Runs page button)
        ▼
validate catalogue (opening cost ≤ A$40,000)
        ▼
runs.config_json  ← frozen copy of the model + catalogue, with a sha256 checksum
        ▼
simulate.js: 60 days in memory (world.js customers + brain.js decisions, seeded RNG)
        ▼  one SQLite transaction: all-or-nothing
HISTORY tables (append-only): days, customers, transactions, transaction_lines, lots,
        inventory_movements, daily_stock, orders, cash_ledger, brain_events
        ▼  GET /api/runs/:id/…  (computed on every request, never stored)
DERIVED reports: declaration · report (Parts 1–2) · findings (Part 3) · assurance (Part 4)
        · days/:day · products/:id · transactions
        ▼
React website (client/)
```

- **Model configuration** (`runs`, `run_products`) is written once when a run starts and then frozen. The Model Declaration is generated from the run's stored config, so it always describes the model that produced that run.
- **History** is append-only and enforced by the database itself (`server/db.js`):
  - Triggers reject any UPDATE or DELETE on run history.
  - A completed run is sealed against new rows in its low-volume tables.
  - A completed run cannot be reopened or reconfigured.
  - There are no PUT, PATCH or DELETE routes.
  - CHECK constraints enforce single-row rules: an order can't take cash below zero, delivery is always next-day, and a daily stock row must balance.
- **Derived reports** (`server/reports/`) are recomputed from history on each request, so the report cannot drift from the data.
- **Commercial Assurance** (`server/reports/assurance.js`) runs 16 independent checks:
  - history completeness
  - inventory reconciliation (ledger = closing stock, daily chain, no negative stock, no expired sales)
  - revenue reconciliation (lines → transactions → days → 60-day total)
  - operating-cash reconciliation (closing = opening + revenue − replenishment; no order exceeds the cash available)
  - an attempt to edit history, which must be refused

  A test corrupts history in six ways and confirms the checks fail.
- All money is stored as integer cents, so reconciliations are exact.

## 4. Customer/demand model and Store Brain (summary)

The full, run-specific version is the in-app **Model Declaration**.

**Product world:**
- 62 products in 8 categories, 25 of them perishable (shelf life 1–60 days).
- Opening inventory costs A$29,364 of the A$40,000 cap. Shelf-stable lines get 21 days of planned demand; more would only create slow stock.

**Customers:**
- Daily visits = 420 × day-of-week factor (Mon 0.95 … Fri 1.10, Sat 0.85, Sun 0.70), with a 30% chance of a wet day (−10% visits), one declared festival weekend (days 27–28, +25%) and ±7% noise.
- Arrival hours follow weekday and weekend profiles (commute, lunch and home-time peaks).
- Each visit has a **shopping mission** drawn by time of day: breakfast, lunch, grab-and-go, dinner top-up, household restock or late-night. The mission sets basket size and category mix.
- Products are chosen by popularity, scaled by a hidden per-run "true preference" factor (σ 0.35) that the plan and the Store Brain never see. That reflects a store opening with no sales history.
- If an item is sold out, the customer tries one substitute 50% of the time; otherwise the demand is recorded as lost.
- Sales come only from unexpired stock, oldest lot first.

**Store Brain (rule-based, reviews at close):**
- **Forecast:** d̂ = 7-day mean of sold + lost demand.
- **Detects:** SOLD_OUT, LOW_STOCK, NEAR_EXPIRY, SLOW_MOVER, and EXPIRED_REMOVED at open.
- **Ordering policy differs by product type:**
  - short-life: daily order-up-to of 2 days, capped at shelf life
  - chilled: reorder below 2 days of cover, up to 4
  - shelf-stable: reorder below 3 days, up to 10 (5 while slow)
- **Safety factors adapt:** up after a sell-out, down after high write-off.
- **Cash constraint:** orders are ranked by urgency and approved only while cash allows. Orders are paid when placed and arrive the next morning; none are placed on Day 60.
- Every decision stores the inputs that triggered it.

## 5. Where to find things in the application

All pages are for the Submitted Run unless you pick another run on the Runs page.

| What | Where (from the top tabs) | Route |
|---|---|---|
| Submitted Run and its ID | top bar on every page; **Runs** tab | `#/runs` |
| Overview / 60-Day Commercial Report | **Overview** | `#/run/RUN-20261014-193008` |
| Model Declaration (assumptions, budget, product data) | **Model Declaration** | `…/declaration` |
| Part 1 · Business performance | **1 · Business** | `…/report` |
| Part 2 · Inventory and autonomous operations | **2 · Operations** | `…/operations` |
| Part 3 · Findings and recommendations | **3 · Findings** | `…/findings` |
| Part 4 · Commercial Assurance | **4 · Assurance** | `…/assurance` |
| Daily Reports (day selector, Days 1–60) | **Daily Reports** | `…/day/1` … `…/day/60` |
| Product ledger (stock by day, lots, orders, events) | any product link | `…/product/RTE-03` |
| Transactions (filter by day/product) | "view all" on a Daily Report, or "transactions" on a product page | `…/transactions?day=3` |

**Trace path:**
- Report figures link to the day, product or transaction behind them.
- Charts are clickable: a day opens its Daily Report.
- Each Store Brain event shows its inputs and the order it caused.

## 6. AI collaboration

**Tools:** Claude Code (Anthropic) was used as a coding and analysis assistant.

**What it helped with:**
- planning the build from the brief
- drafting the product catalogue and demand configuration
- writing the Express/SQLite/React code and the tests
- calibration runs
- reviewing report wording against the data

**What remained my responsibility:** the modelling decisions, checking the output, choosing the Submitted Run, and the conclusions in Part 3.

**My own review of AI-generated output.** The product catalogue (`server/seed/products.json`) was drafted with AI assistance. I checked it myself before it was used:

- the product prices
- the categories each product is assigned to
- the catalogue as a whole

`npm run catalogue` re-checks the rules the catalogue must follow: every price above its cost, a valid shelf life for each perishable product, and an opening cost within the A$40,000 cap.

**Other corrections made during the AI-assisted build** (a summary of the main items from my build log):

1. **Catalogue margins.** The first drink costs gave a 51% margin, which is too rich even for convenience pricing. Costs were raised; the category is now at 47.6%.
2. **A demand model that could never be wrong.** Demand was first generated from exactly the numbers used to plan opening stock, so no shelf-stable product could ever become a slow mover. A hidden per-run preference factor was added. The products the Store Brain then flagged were the ones actually selling 26–52% below plan.
3. **Noisy alerts.** LOW_STOCK fired 510 times in 60 days, mostly on routine perishable reorders. The thresholds were moved below each policy's normal level, giving about 120 meaningful alerts.
4. **Rejected: filling the A$40,000 budget.** Extra shelf-stable cover would only become slow stock.
5. **Findings that didn't match the evidence.** Two report sentences were rewritten to follow the data:
   - "under-planned lines risk early sell-outs", which was contradicted by only 1 of 42 lost units falling in week 1
   - a hard-coded "Ready to eat is the largest category"
6. **Performance.** An assurance query (a FULL JOIN of aggregates) took 57 seconds. It was rewritten to run in 0.3 s.

## 7. Known technical and modelling limitations

- **Demand is assumed, not calibrated.** Traffic, missions, basket sizes, weekday factors and the plan error are modelling assumptions for a store that does not exist yet. Real trading data is needed to validate them.
- **Outside the model boundary (set by the client):** rent, wages, utilities, card fees, fit-out and hardware. Gross profit is not net profit, and the growing cash balance is not evidence of viability.
- **Fixed prices and costs** for 60 days: no supplier failures, shrinkage, theft or shelf-capacity limits.
- **No markdowns:** near-expiry stock is flagged but not discounted.
- **The forecast is a flat 7-day average** (not weekday-aware). This is deliberate and documented, and it drives finding 1.
- **A fixed one-day lead time** for every supplier.
- **Runs are reproducible from their seed and model version**, but a new run is not expected to match the Submitted Run's results.
- **Only some tables are insert-sealed.** The four high-volume history tables (customers, transactions, lines, stock movements) are protected against UPDATE and DELETE, but are not insert-sealed for performance. Rows appended to them outside the app would break the revenue and inventory reconciliations, so they would show as FAIL in Commercial Assurance.

## 8. Project layout

```
server/
  index.js, routes.js        Express app and GET-only reporting API (+ POST /api/runs)
  db.js, schema.sql          SQLite schema, append-only triggers
  sim/                       config.js (model), world.js (customers), brain.js (Store Brain), simulate.js, rng.js, catalogue.js
  reports/                   report.js (Parts 1–2), findings.js (Part 3), assurance.js (Part 4), daily.js, declaration.js
  seed/products.json         product catalogue seed
  scripts/                   new-run, submit, catalogue, calibrate
  test/                      node:test suites
client/src/                  React pages, charts, UI components
data/supermarket.db          SQLite database with the Submitted Run
```
