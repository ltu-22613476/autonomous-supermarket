import { CATEGORIES } from "./config.js";

export function policyClass(product, brain) {
  if (!product.perishable) return "ambient";
  return product.shelf_life_days <= brain.policies.shortLife.maxShelfLifeDays ? "shortLife" : "chilled";
}

export const openingCostCents = (products) =>
  products.reduce((sum, p) => sum + p.wholesale_cost * p.initial_qty, 0);

const isInt = (n, min) => Number.isInteger(n) && n >= min;
const sumsToOne = (obj) => Math.abs(Object.values(obj).reduce((a, b) => a + b, 0) - 1) < 1e-9;

export function validateCatalogue(products, config) {
  const errors = [];
  const ids = new Set();
  for (const p of products) {
    const at = `${p.id ?? "?"}:`;
    if (!p.id || ids.has(p.id)) errors.push(`${at} missing or duplicate id`);
    ids.add(p.id);
    if (!p.name) errors.push(`${at} missing name`);
    if (!CATEGORIES[p.category]) errors.push(`${at} unknown category "${p.category}"`);
    if (!isInt(p.wholesale_cost, 1) || !isInt(p.retail_cost, 1)) errors.push(`${at} cost/price must be positive integer cents`);
    if (p.retail_cost <= p.wholesale_cost) errors.push(`${at} price must exceed cost`);
    if (p.perishable ? !isInt(p.shelf_life_days, 1) : p.shelf_life_days != null) {
      errors.push(`${at} perishable products need integer shelf_life_days >= 1; others need null`);
    }
    if (!(p.popularity > 0)) errors.push(`${at} popularity must be > 0`);
    if (!isInt(p.case_qty, 1)) errors.push(`${at} case_qty must be an integer >= 1`);
    if (!isInt(p.initial_qty, 0)) errors.push(`${at} initial_qty must be an integer >= 0`);
  }

  const cost = openingCostCents(products);
  if (cost > config.finance.inventoryBudgetCents) {
    errors.push(`opening inventory cost ${cost} cents exceeds budget ${config.finance.inventoryBudgetCents}`);
  }

  for (const [name, m] of Object.entries(config.missions)) {
    if (!sumsToOne(m.categories)) errors.push(`mission ${name}: category weights must sum to 1`);
    for (const cat of Object.keys(m.categories)) {
      if (!products.some((p) => p.category === cat)) errors.push(`mission ${name}: no products in category ${cat}`);
    }
  }
  for (const [type, bands] of Object.entries(config.missionMix)) {
    for (const [band, mix] of Object.entries(bands)) {
      if (!sumsToOne(mix)) errors.push(`missionMix ${type}.${band} must sum to 1`);
      for (const m of Object.keys(mix)) if (!config.missions[m]) errors.push(`missionMix ${type}.${band}: unknown mission ${m}`);
    }
  }
  return errors;
}
