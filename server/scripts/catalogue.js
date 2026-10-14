import fs from "node:fs";
import config, { CATEGORIES } from "../sim/config.js";
import { expectedDailyUnits, expectedDailyVisits } from "../sim/world.js";
import { policyClass, openingCostCents, validateCatalogue } from "../sim/catalogue.js";

const file = new URL("../seed/products.json", import.meta.url);
const products = JSON.parse(fs.readFileSync(file, "utf8"));
const expected = expectedDailyUnits(config, products);

function openingQty(p) {
  const { opening, brain } = config;
  const cover = {
    ambient: opening.ambientCoverDays,
    shortLife: Math.min(opening.shortLifeCoverDays, p.shelf_life_days),
    chilled: Math.min(opening.chilledCoverDays, p.shelf_life_days),
  }[policyClass(p, brain)];
  const cases = Math.max(1, Math.ceil((expected[p.id] * cover) / p.case_qty));
  return cases * p.case_qty;
}

if (process.argv.includes("--write")) {
  for (const p of products) p.initial_qty = openingQty(p);
  fs.writeFileSync(file, "[\n" + products.map((p) => "  " + JSON.stringify(p)).join(",\n") + "\n]\n");
  console.log("initial_qty written to seed/products.json\n");
}

const $ = (cents) => (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const rows = Object.entries(CATEGORIES).map(([key, label]) => {
  const ps = products.filter((p) => p.category === key);
  const units = ps.reduce((s, p) => s + expected[p.id], 0);
  const rev = ps.reduce((s, p) => s + expected[p.id] * p.retail_cost, 0);
  const cogs = ps.reduce((s, p) => s + expected[p.id] * p.wholesale_cost, 0);
  const open = openingCostCents(ps);
  return {
    category: label,
    skus: ps.length,
    perishable: ps.filter((p) => p.perishable).length,
    "units/day": units.toFixed(0),
    "revenue/day": $(rev),
    margin: ((1 - cogs / rev) * 100).toFixed(1) + "%",
    "opening cost": $(open),
    "cover days": (open / cogs).toFixed(1),
    _rev: rev,
    _cogs: cogs,
  };
});
console.table(rows.map(({ _rev, _cogs, ...r }) => r));

const rev = rows.reduce((s, r) => s + r._rev, 0);
const cogs = rows.reduce((s, r) => s + r._cogs, 0);
const visits = expectedDailyVisits(config);
const cost = openingCostCents(products);
console.log(`Expected visits/day      ${visits.toFixed(0)}`);
console.log(`Expected revenue/day     ${$(rev)}   (60 days ≈ ${$(rev * 60)})`);
console.log(`Expected value/visit     ${$(rev / visits)}`);
console.log(`Expected COGS/day        ${$(cogs)}   gross margin ${((1 - cogs / rev) * 100).toFixed(1)}%`);
console.log(`Opening inventory cost   ${$(cost)} of ${$(config.finance.inventoryBudgetCents)} budget (${$(config.finance.inventoryBudgetCents - cost)} unused)`);

const errors = validateCatalogue(products, config);
if (errors.length) {
  console.error(`\n${errors.length} problem(s):\n- ` + errors.join("\n- "));
  process.exit(1);
}
console.log(`\nOK: ${products.length} products valid, opening cost within budget.`);
