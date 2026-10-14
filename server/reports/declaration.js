import { CATEGORIES } from "../sim/config.js";

const money = (c) => `A$${(c / 100).toLocaleString("en-AU", { maximumFractionDigits: 0 })}`;
const pctList = (obj, labels = {}) =>
  Object.entries(obj).map(([k, v]) => `${labels[k] ?? k} ${Math.round(v * 100)}%`).join(", ");

export function declaration(db, runId) {
  const run = db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
  if (!run) return null;
  const c = JSON.parse(run.config_json);
  const products = c.products.map(({ unit_cost_cents, unit_price_cents, ...p }) =>
    ({ wholesale_cost: unit_cost_cents, retail_cost: unit_price_cents, ...p }));
  const b = c.brain;
  const sm = b.slowMover;
  const sf = b.safetyFactor;
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const missionLabels = Object.fromEntries(Object.entries(c.missions).map(([k, m]) => [k, m.label]));
  const count = (f) => products.filter(f).length;

  const sections = [
    {
      title: "Product world and opening inventory",
      points: [
        `${products.length} products in ${Object.keys(CATEGORIES).length} categories (${Object.values(CATEGORIES).join(", ")}), sized for a small IGA-style CBD store.`,
        `${count((p) => p.perishable)} perishable products with shelf lives of ${Math.min(...products.filter((p) => p.perishable).map((p) => p.shelf_life_days))}–${Math.max(...products.filter((p) => p.perishable).map((p) => p.shelf_life_days))} days; ${count((p) => !p.perishable)} shelf-stable products.`,
        `Prices and unit costs are fictional CBD convenience-format assumptions (planned gross margin ≈ 43%), not IGA data.`,
        `Opening stock = planned daily demand × cover days, rounded up to whole supplier cases: ${c.opening.ambientCoverDays} days for shelf-stable, ${c.opening.chilledCoverDays} for chilled, ${c.opening.shortLifeCoverDays} for short-life (capped at shelf life).`,
        `Opening inventory cost ${money(run.opening_inventory_cost_cents)} of the ${money(run.inventory_budget_cents)} cap. The rest is deliberately unspent: unused budget does not become cash, and extra shelf-stable cover would only become slow stock.`,
        `Opening operating cash ${money(run.opening_cash_cents)}, used only for replenishment. Rent, wages, utilities, fit-out and other overheads are outside the model, so gross profit is not net profit.`,
      ],
    },
    {
      title: "How customer activity is generated",
      points: [
        `Simulation starts ${c.store.startDate} (Day 1 = Monday) and runs ${c.store.days} days. Store open ${c.store.hours[0]}:00–${c.store.hours.at(-1) + 1}:00.`,
        `Daily visits = ${c.traffic.baseWeekdayVisits} × day-of-week factor (${weekdays.map((d, i) => `${d} ${c.traffic.dayOfWeekFactors[i]}`).join(", ")}) × weather × event × random noise (σ ${Math.round(c.traffic.noiseSd * 100)}%). CBD office workers drive weekdays; weekends are lighter.`,
        `Each day is wet with probability ${c.traffic.wetDay.probability} (visits ×${c.traffic.wetDay.trafficFactor}; umbrella and soup demand boosted).`,
        ...c.traffic.events.map((e) => `Declared event: ${e.name}, days ${e.days.join(" and ")} — visits ×${e.trafficFactor}, more grab-and-go and late-night trips.`),
        `Arrival hour follows separate weekday and weekend hourly profiles: weekday peaks at 07–09 (commute), 12–14 (lunch) and 17–19 (home-time); weekends are flatter, peaking late morning to mid-afternoon.`,
        `A "customer" is one store visit. A visit with nothing available to buy leaves without a transaction, so customers ≥ transactions.`,
      ],
    },
    {
      title: "How shopping behaviour and product demand are generated",
      points: [
        `Each visit has one shopping mission, drawn from the time-of-day band and day type. Missions: ${Object.values(missionLabels).join(", ")}.`,
        ...Object.entries(c.missions).map(([, m]) => `${m.label}: about ${m.meanItems} items (1 + Poisson); categories ${pctList(m.categories, CATEGORIES)}.`),
        `Within a category a product is chosen by its popularity weight; drinks and snacks are bought two at a time with probability ${c.shopping.multiBuy.probability}.`,
        `Demand vs plan: the store has no sales history, so each run draws a hidden per-product preference factor (lognormal, mean 1, σ ${c.shopping.preferenceSd}). Customers shop by true preference; the opening plan and the Store Brain's day-1 forecast use the plan only and must learn the difference from sales.`,
        `If a wanted product is sold out, the customer tries one other product in the same category with probability ${c.shopping.substituteProbability}; otherwise the unmet units are recorded as lost demand.`,
        `Sales come only from unexpired stock on hand, oldest lot first (FIFO). No sale can exceed the stock available.`,
      ],
    },
    {
      title: "How perishable stock and shelf life are handled",
      points: [
        `Every delivery is a stock lot with a received day and, for perishables, an expiry day = received day + shelf life. A lot can be sold for shelf-life days.`,
        `Each morning, after yesterday's order arrives and before customers, lots that have reached their expiry day are removed and written off at cost.`,
        `At close, units that will expire at the next open are flagged NEAR_EXPIRY and excluded from the stock the Brain counts as usable tomorrow.`,
        `No markdowns or discounts are modelled: all sales are at the catalogue price.`,
      ],
    },
    {
      title: "How the Store Brain identifies stock, expiry and slow-moving conditions",
      points: [
        `The Store Brain is rule-based. It reviews every product at close using its forecast daily demand: the mean of (units sold + lost demand) over the last ${b.forecastWindowDays} days, with the plan filling days before history exists. The forecast is not weekday-aware.`,
        `SOLD_OUT: stock reached 0 during the day or demand was lost. LOW_STOCK: usable cover below ${b.policies.shortLife.lowStockDays} day (short-life), ${b.policies.chilled.lowStockDays} day (chilled) or ${b.policies.ambient.lowStockDays} days (shelf-stable), which is below each policy's normal operating level.`,
        `EXPIRED_REMOVED at open; NEAR_EXPIRY at close.`,
        `SLOW_MOVER: shelf-stable stock above ${sm.coverDaysThreshold} days of cover at observed demand (from day ${sm.minDaysElapsed}), cleared below ${sm.clearBelowCoverDays} days; or a perishable writing off more than ${sm.perishableWriteOffRate * 100}% of units over ${b.forecastWindowDays} days.`,
        `Each event stores the inputs that triggered it, and links to the order placed in response.`,
      ],
    },
    {
      title: "How replenishment decisions are made under the cash constraint",
      points: [
        `Orders are placed at close, paid from operating cash immediately, and arrive before customers the next morning (fixed one-day lead time). No orders are placed on Day ${c.store.days}.`,
        `Short-life (≤ ${b.policies.shortLife.maxShelfLifeDays}-day shelf life): reviewed daily, order up to forecast daily demand × min(${b.policies.shortLife.orderUpToDays}, shelf life) days.`,
        `Chilled: reorder below ${b.policies.chilled.reorderPointDays} days of usable cover, up to ${b.policies.chilled.orderUpToDays} days (capped at shelf life). Shelf-stable: reorder below ${b.policies.ambient.reorderPointDays} days, up to ${b.policies.ambient.orderUpToDays} days (${sm.slowOrderUpToDays} days while flagged slow).`,
        `Targets are multiplied by a per-product safety factor: +${sf.sellOutStep} after a sell-out (max ${sf.max}), −${sf.writeOffStep} after high write-off (min ${sf.min}), at most once every ${sf.cooldownDays} days. Quantities round up to whole supplier cases.`,
        `Cash constraint: candidate orders are ranked (A-class sold out → perishable low stock → other low stock → routine top-up, then by gross profit per day) and approved while cost ≤ cash available. An order that cannot be afforded is cut to the cases affordable and recorded as CASH_CONSTRAINED. The database rejects any order that would take cash below zero.`,
      ],
    },
    {
      title: "Other material assumptions and limitations",
      points: [
        `Costs and prices are fixed for 60 days; no supplier failures, shrinkage, theft or shelf-capacity limits.`,
        `All demand parameters are assumptions for a store that does not exist yet. The model is a pre-operational prototype: real operating data is needed to validate and calibrate it.`,
        `Run seed ${run.seed}: the same seed and model version reproduce the same history.`,
      ],
    },
  ];

  return {
    runId,
    modelVersion: run.model_version,
    seed: run.seed,
    createdAt: run.created_at,
    configSha256: run.config_sha256,
    budget: { capCents: run.inventory_budget_cents, usedCents: run.opening_inventory_cost_cents, openingCashCents: run.opening_cash_cents },
    sections,
    products: products.map((p) => ({
      id: p.id, name: p.name, category: p.category, categoryLabel: CATEGORIES[p.category],
      wholesaleCost: p.wholesale_cost, retailCost: p.retail_cost, initialQty: p.initial_qty,
      openingCostCents: p.initial_qty * p.wholesale_cost, perishable: p.perishable, shelfLifeDays: p.shelf_life_days,
      caseQty: p.case_qty, policy: p.policy_class, velocity: p.velocity_class, plannedDailyUnits: p.planned_daily_units,
      demandFactor: p.demand_factor,
    })),
  };
}
