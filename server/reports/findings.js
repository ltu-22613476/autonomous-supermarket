import { runQuery, productStats } from "./report.js";
import { CATEGORIES } from "../sim/config.js";

const $ = (cents) => `$${Math.round(cents / 100).toLocaleString("en-AU")}`;
const pct = (part, whole) => (whole ? Math.round((1000 * part) / whole) / 10 : 0);
const list = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

export function findings(db, runId) {
  const run = db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
  if (!run) return null;
  const { all, get } = runQuery(db, runId);
  const D = run.days;
  const config = JSON.parse(run.config_json);
  const products = productStats(db, runId, D);
  const totals = get(`SELECT sum(revenue_cents) rev, sum(cogs_cents) cogs, sum(writeoff_cents) wo, sum(writeoff_units) wou,
      sum(replenishment_spend_cents) spend FROM days WHERE run_id = @run`);
  return {
    runId,
    findings: [perishables(), openingPlan(), workingCapital()],
  };

  function perishables() {
    const shortLife = products.filter((p) => p.policy_class === "shortLife");
    const shelf = Object.fromEntries(config.products.map((p) => [p.id, p.shelf_life_days]));
    const worst = [...products].sort((a, b) => b.writeoffCents - a.writeoffCents)[0];
    const cat = all(`SELECT r.category, sum(s.expired * r.wholesale_cost) cents FROM daily_stock s JOIN run_products r USING (run_id, product_id)
      WHERE s.run_id = @run GROUP BY r.category ORDER BY cents DESC LIMIT 2`);
    const byUnsoldDay = all(`SELECT prev.weekday, sum(s.expired) units, count(DISTINCT s.day) days
      FROM daily_stock s JOIN run_products r USING (run_id, product_id) JOIN days prev ON prev.run_id = s.run_id AND prev.day = s.day - 1
      WHERE s.run_id = @run AND r.policy_class = 'shortLife' GROUP BY prev.weekday`);
    const shortLifeExpired = byUnsoldDay.reduce((s, r) => s + r.units, 0);
    const weekendLeft = byUnsoldDay.filter((r) => r.weekday === "Sat" || r.weekday === "Sun").reduce((s, r) => s + r.units, 0);
    const weekendShare = pct(weekendLeft, shortLifeExpired);
    const soldOutByType = get(`SELECT sum(CASE WHEN d.is_weekend = 0 THEN 1 ELSE 0 END) weekday, sum(d.is_weekend) weekend
      FROM daily_stock s JOIN run_products r USING (run_id, product_id) JOIN days d USING (run_id, day)
      WHERE s.run_id = @run AND r.policy_class = 'shortLife' AND s.lost_demand > 0`);
    const swings = get(`SELECT count(*) n FROM brain_events WHERE run_id = @run AND type = 'ADJUST_SAFETY' AND product_id = @pid`, { pid: worst.id }).n;
    const half = Math.floor(D / 2);
    const halves = get(`SELECT sum(CASE WHEN day <= @half THEN expired END) e1, sum(CASE WHEN day <= @half THEN sold END) s1,
        sum(CASE WHEN day > @half THEN expired END) e2, sum(CASE WHEN day > @half THEN sold END) s2
      FROM daily_stock WHERE run_id = @run AND product_id = @pid`, { pid: worst.id, half });
    const rate1 = pct(halves.e1, halves.e1 + halves.s1);
    const rate2 = pct(halves.e2, halves.e2 + halves.s2);
    const notImproving = rate2 >= rate1 - 2;
    const ww = get(`SELECT avg(CASE WHEN is_weekend = 0 THEN customers END) wd, avg(CASE WHEN is_weekend = 1 THEN customers END) we FROM days WHERE run_id = @run`);
    const weekendDip = Math.round(100 * (1 - ww.we / ww.wd));
    const shortLifeWriteoff = shortLife.reduce((s, p) => s + p.writeoffCents, 0);
    const weekendConcentrated = weekendShare > 100 * (2 / 7) + 10;
    const topRevenueCat = get(`SELECT r.category FROM transaction_lines l JOIN run_products r USING (run_id, product_id)
      WHERE l.run_id = @run GROUP BY r.category ORDER BY sum(l.line_total_cents) DESC LIMIT 1`).category;

    return {
      id: 1,
      kind: "problem",
      title: "Short-life fresh food trades waste against availability, and the flat forecast makes both worse",
      observation:
        `Expired stock cost ${$(totals.wo)} over ${D} days (${pct(totals.wo, totals.cogs)}% of COGS), led by ${list(cat.map((c) => CATEGORIES[c.category]))}. ` +
        `${worst.name} alone wrote off ${worst.writeoffUnits} units (${worst.writeoffRatePct}% of units received for sale) while still selling out on ${worst.soldOutDays} day(s).`,
      evidence: [
        { label: "Total write-off at cost", value: `${$(totals.wo)} (${totals.wou} units)`, link: "operations" },
        { label: "Short-life lines' share of write-off", value: `${$(shortLifeWriteoff)} (${pct(shortLifeWriteoff, totals.wo)}%)`, link: "operations" },
        { label: `${worst.name}: write-off rate / sold-out days / safety-factor changes`, value: `${worst.writeoffRatePct}% / ${worst.soldOutDays} / ${swings}`, link: `product/${worst.id}` },
        { label: `${worst.name}: write-off rate, days 1–${half} vs ${half + 1}–${D}`, value: `${rate1}% → ${rate2}%`, link: `product/${worst.id}` },
        { label: "Short-life units left unsold on Saturday or Sunday", value: `${weekendShare}% of short-life write-off (2 of 7 days = 29%)`, link: "operations" },
        { label: "Short-life sell-outs on weekdays vs weekends", value: `${soldOutByType.weekday ?? 0} vs ${soldOutByType.weekend ?? 0} product-days`, link: "operations" },
        { label: "Weekend visits vs weekdays", value: `${weekendDip}% fewer`, link: "report" },
      ],
      diagnosis:
        `Short-life lines (${Math.min(...shortLife.map((p) => shelf[p.id]))}–${Math.max(...shortLife.map((p) => shelf[p.id]))} day shelf life) are reordered every evening up to about two days of forecast demand, and the forecast is a flat ${config.brain.forecastWindowDays}-day average that ignores the weekly pattern. ` +
        (weekendConcentrated
          ? `Because weekend trade is ${weekendDip}% lighter, stock ordered on Friday and Saturday at weekday levels is left over and expires at the Sunday and Monday opens, while busy weekdays run out. `
          : `Demand swings day to day, so a fixed cover target both over-supplies quiet days and runs short on busy ones. `) +
        `The Store Brain's safety factor then chases the last event — raised after a sell-out, cut after write-off — rather than settling` +
        (notImproving
          ? `: ${worst.name}'s write-off rate did not fall between the first and second ${half} days (${rate1}% → ${rate2}%), so adapting the buffer alone does not fix a forecast that ignores the weekday pattern.`
          : `; ${worst.name}'s write-off rate did fall (${rate1}% → ${rate2}%), but sell-outs continued.`),
      implication:
        `Write-off is a direct gross-profit loss: ${$(totals.wo)} in ${D} days ≈ ${$((totals.wo * 365) / D)} a year at this volume, plus lost weekday sales on the same lines. ` +
        (topRevenueCat === cat[0]?.category
          ? `${CATEGORIES[topRevenueCat]} is also the store's largest revenue category, so the problem sits where the money is.`
          : `The heaviest write-off is in ${CATEGORIES[cat[0]?.category] ?? "perishables"}, while the largest revenue category is ${CATEGORIES[topRevenueCat]}.`),
      recommendation:
        `Make short-life forecasts weekday-aware (a day-of-week index on the forecast) and order less on Friday and Saturday evenings; trial an evening markdown on NEAR_EXPIRY stock; ` +
        `ask suppliers about smaller packs or split deliveries for ${worst.name}. Measure the change in write-off % and sold-out days over the next 4 weeks of real trading.`,
      limitation:
        `Weekend and weekday demand levels and their randomness are modelling assumptions, and markdown is not modelled, so the size of the improvement is not proven by this run.`,
    };
  }

  function openingPlan() {
    const below = products.filter((p) => p.vsPlanPct < 75);
    const above = products.filter((p) => p.vsPlanPct > 125);
    const flagged = all(`SELECT e.product_id id, r.name, min(e.day) day,
        json_extract(e.data_json, '$.usable') * r.wholesale_cost value
      FROM brain_events e JOIN run_products r USING (run_id, product_id)
      WHERE e.run_id = @run AND e.type = 'SLOW_MOVER' AND r.policy_class = 'ambient' GROUP BY e.product_id ORDER BY value DESC`);
    const flaggedValue = flagged.reduce((s, f) => s + f.value, 0);
    const clearedDay = (id) => get(`SELECT min(day) d FROM brain_events WHERE run_id = @run AND product_id = @pid AND type = 'SLOW_MOVER_CLEARED'`, { pid: id }).d;
    for (const f of flagged) f.cleared = clearedDay(f.id);
    const stillSlow = flagged.filter((f) => !f.cleared);
    const clearedDays = flagged.filter((f) => f.cleared).map((f) => f.cleared);
    const early = get(`SELECT sum(CASE WHEN day <= 7 THEN lost_demand ELSE 0 END) wk1, sum(lost_demand) total FROM daily_stock WHERE run_id = @run`);
    const unspent = run.inventory_budget_cents - run.opening_inventory_cost_cents;
    const weatherIds = new Set(Object.keys(config.traffic.wetDay.productBoost));
    const reviewable = stillSlow.filter((f) => !weatherIds.has(f.id));
    const weatherSlow = stillSlow.filter((f) => weatherIds.has(f.id));
    const earlyRisk = early.total > 0 && early.wk1 / early.total > 7 / D + 0.1;
    const closing = get(`SELECT closing_inventory_cents v FROM days WHERE run_id = @run AND day = ${D}`).v;

    return {
      id: 2,
      kind: "problem",
      title: "The opening range was sized without sales history: some lines over-stocked, others under-planned",
      observation:
        `${below.length} of ${products.length} products sold more than 25% below the opening plan and ${above.length} sold more than 25% above it. ` +
        (flagged.length
          ? `The Store Brain flagged ${flagged.length} shelf-stable line(s) as slow movers (first on day ${Math.min(...flagged.map((f) => f.day))}), holding ${$(flaggedValue)} of stock at the time; ${stillSlow.length ? `${stillSlow.length} ${stillSlow.length === 1 ? "was" : "were"} still flagged at day ${D}` : `all had cleared by day ${D}`}.`
          : `No shelf-stable line crossed the slow-mover threshold.`),
      evidence: [
        { label: "Products selling < 75% / > 125% of plan", value: `${below.length} / ${above.length}`, link: "report" },
        ...flagged.slice(0, 3).map((f) => ({ label: `Slow mover: ${f.name} (day ${f.day})`, value: `${$(f.value)} of stock when flagged`, link: `product/${f.id}` })),
        { label: "Lost demand in week 1 vs whole run", value: `${early.wk1} of ${early.total} units`, link: "operations" },
        { label: "Opening inventory used vs cap", value: `${$(run.opening_inventory_cost_cents)} of ${$(run.inventory_budget_cents)} (${$(unspent)} unspent)`, link: "declaration" },
        { label: `Closing inventory day ${D}`, value: $(closing), link: "operations" },
      ],
      diagnosis:
        `Opening quantities were set from the pre-opening plan (${config.opening.ambientCoverDays} days of planned demand for shelf-stable lines), and actual customer preference differs from any plan made without history. ` +
        `Generous opening cover turns a forecasting error into idle stock. The Store Brain corrected course once it had a week of sales: slow lines had their order-up-to cut to ${config.brain.slowMover.slowOrderUpToDays} days, and under-planned lines were reordered on observed demand.`,
      implication:
        (stillSlow.length
          ? `Capital sits in slow lines that will take weeks to sell (${$(flaggedValue)} when flagged), and shelf space a small store cannot spare is used by them. `
          : flagged.length
            ? `Capital and shelf space were tied up in slow lines (${$(flaggedValue)} of stock when flagged) until their cover ran down: the flags cleared between day ${Math.min(...clearedDays)} and day ${Math.max(...clearedDays)}. `
            : ``) +
        (earlyRisk
          ? `Under-planned lines sold out early, before the Brain had learned their real demand: ${early.wk1} of ${early.total} lost units fell in week 1.`
          : `Under-planning did not cause early sell-outs in this run (${early.wk1} of ${early.total} lost units fell in week 1): shelf-stable opening cover absorbed the error and perishables are reordered daily from observed sales.`),
      recommendation:
        `Open with less shelf-stable cover (around 10–14 days rather than ${config.opening.ambientCoverDays}), keep part of the budget for a top-up after week 1, and use the first two weeks of real sales to recalibrate the plan. ` +
        (reviewable.length
          ? `Review ${list(reviewable.slice(0, 3).map((f) => f.name))} for markdown, smaller facings or delisting at the 30-day review.`
          : `Review all lines selling below 75% of plan at the 30-day review.`) +
        (weatherSlow.length
          ? ` ${list(weatherSlow.map((f) => f.name))} ${weatherSlow.length === 1 ? "is" : "are"} weather-driven: ${weatherSlow.length === 1 ? "its" : "their"} stock builds up after rainy spells, so set a lower fixed stock level rather than delisting on this signal.`
          : ""),
      limitation:
        `The gap between plan and true demand is a modelled assumption (a hidden per-product factor, σ ${config.shopping.preferenceSd}); the real size of the error is unknown until the store trades.`,
    };
  }

  function workingCapital() {
    const c = get(`SELECT min(closing_cash_cents) minCash, (SELECT day FROM days WHERE run_id = @run ORDER BY closing_cash_cents LIMIT 1) minDay,
        max(replenishment_spend_cents) maxSpend, (SELECT closing_cash_cents FROM days WHERE run_id = @run AND day = ${D}) closing FROM days WHERE run_id = @run`);
    const o = get("SELECT count(*) n, coalesce(sum(constrained), 0) constrained FROM orders WHERE run_id = @run");
    const lowCash = get("SELECT count(*) n FROM brain_events WHERE run_id = @run AND type = 'LOW_CASH'").n;
    const bound = o.constrained > 0;

    return {
      id: 3,
      kind: "trade-off",
      title: bound
        ? "Cash limited replenishment on some days"
        : "Cash never limited replenishment, but only because overheads are outside the model",
      observation: bound
        ? `${o.constrained} of ${o.n} replenishment orders were cut back for lack of cash; the lowest closing cash was ${$(c.minCash)} on day ${c.minDay}.`
        : `None of the ${o.n} replenishment orders was cut back for cash. The lowest closing cash was ${$(c.minCash)} (day ${c.minDay}), and cash rose from ${$(run.opening_cash_cents)} to ${$(c.closing)} by day ${D}.`,
      evidence: [
        { label: "Cash-constrained orders", value: `${o.constrained} of ${o.n}`, link: "operations" },
        { label: "Low-cash warnings", value: `${lowCash}`, link: "operations" },
        { label: "Lowest closing cash", value: `${$(c.minCash)} (day ${c.minDay})`, link: `day/${c.minDay}` },
        { label: "Largest single day of replenishment", value: $(c.maxSpend), link: "operations" },
        { label: "Replenishment spend vs sales revenue", value: `${$(totals.spend)} vs ${$(totals.rev)} (${pct(totals.spend, totals.rev)}%)`, link: "assurance" },
        { label: `Closing cash day ${D}`, value: $(c.closing), link: `day/${D}` },
      ],
      diagnosis:
        `Each day's replenishment is roughly that day's cost of goods sold, and it is paid from the same day's takings, so after the opening stock runs down the store is cash-positive every day. ` +
        `Inside the model boundary the only cash outflow is replenishment; rent, wages for remote monitoring, energy, card fees and hardware are excluded.`,
      implication:
        `Within the model, the ${$(run.opening_cash_cents)} opening operating cash was more than replenishment needed (the largest day was ${$(c.maxSpend)}). ` +
        `The growing balance is gross margin before overheads, not profit, and must not be read as evidence that the store is viable.`,
      recommendation:
        `Before the next stage, add the main overhead outflows (rent, payroll for remote supervision, energy, payment fees) to the cash model and set an operating-cash floor (for example 3× the largest replenishment day, ${$(3 * c.maxSpend)}) with excess swept daily. ` +
        `Re-test whether replenishment is ever cash-constrained once those costs are included.`,
      limitation:
        `Overheads, supplier payment terms and card settlement delays are outside the model boundary set by the client, so this run cannot say whether the store is cash-viable.`,
    };
  }
}

