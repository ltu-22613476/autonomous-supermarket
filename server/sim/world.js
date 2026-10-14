export const dayType = (dow) => (dow >= 5 ? "weekend" : "weekday");

export function bandOf(config, hour) {
  return config.bands.find((b) => hour >= b.from && hour <= b.to).name;
}

export function missionShares(config, type) {
  const weights = config.hourlyProfile[type];
  const total = weights.reduce((a, b) => a + b, 0);
  const shares = {};
  config.store.hours.forEach((hour, i) => {
    for (const [m, p] of Object.entries(config.missionMix[type][bandOf(config, hour)])) {
      shares[m] = (shares[m] ?? 0) + (weights[i] / total) * p;
    }
  });
  return shares;
}

export function expectedDailyUnits(config, products) {
  const { traffic, shopping, missions } = config;
  const weatherAdj = 1 - traffic.wetDay.probability * (1 - traffic.wetDay.trafficFactor);
  const popTotal = {};
  for (const p of products) popTotal[p.category] = (popTotal[p.category] ?? 0) + p.popularity;

  const units = Object.fromEntries(products.map((p) => [p.id, 0]));
  traffic.dayOfWeekFactors.forEach((factor, dow) => {
    const visits = (traffic.baseWeekdayVisits * factor * weatherAdj) / 7;
    for (const [m, share] of Object.entries(missionShares(config, dayType(dow)))) {
      for (const [cat, catWeight] of Object.entries(missions[m].categories)) {
        const qty = shopping.multiBuy.categories.includes(cat) ? 1 + shopping.multiBuy.probability : 1;
        const catUnits = visits * share * missions[m].meanItems * catWeight * qty;
        for (const p of products) {
          if (p.category === cat) units[p.id] += (catUnits * p.popularity) / popTotal[cat];
        }
      }
    }
  });
  return units;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function createWorld(config, products, rng) {
  const { traffic, missions, shopping } = config;
  const byCategory = {};
  for (const p of products) (byCategory[p.category] ??= []).push(p);

  function dayConditions(day) {
    const date = new Date(`${config.store.startDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + day - 1);
    const dow = (date.getUTCDay() + 6) % 7;
    const wet = rng.chance(traffic.wetDay.probability);
    const event = traffic.events.find((e) => e.days.includes(day)) ?? null;
    const noise = Math.max(0.5, 1 + rng.normal(0, traffic.noiseSd));
    const visits = Math.round(
      traffic.baseWeekdayVisits *
        traffic.dayOfWeekFactors[dow] *
        (wet ? traffic.wetDay.trafficFactor : 1) *
        (event ? event.trafficFactor : 1) *
        noise,
    );
    return {
      day,
      date: date.toISOString().slice(0, 10),
      weekday: WEEKDAYS[dow],
      type: dayType(dow),
      wet,
      event,
      visits,
    };
  }

  function productWeight(p, cond) {
    return p.popularity * (p.demand_factor ?? 1) * (cond.wet ? traffic.wetDay.productBoost[p.id] ?? 1 : 1);
  }

  function customer(cond) {
    const hour = rng.pick(config.store.hours.map((h, i) => [h, config.hourlyProfile[cond.type][i]]));
    const mix = config.missionMix[cond.type][bandOf(config, hour)];
    const boost = cond.event?.missionBoost ?? {};
    const mission = rng.pick(Object.entries(mix).map(([m, p]) => [m, p * (boost[m] ?? 1)]));
    const spec = missions[mission];
    const items = 1 + rng.poisson(spec.meanItems - 1);
    const wanted = new Map();
    for (let i = 0; i < items; i++) {
      const category = rng.pick(Object.entries(spec.categories));
      const p = rng.pick(byCategory[category].map((p) => [p, productWeight(p, cond)]));
      const qty = shopping.multiBuy.categories.includes(category) && rng.chance(shopping.multiBuy.probability) ? 2 : 1;
      wanted.set(p, (wanted.get(p) ?? 0) + qty);
    }
    return { hour, mission, wanted };
  }

  function customersFor(cond) {
    const list = Array.from({ length: cond.visits }, () => customer(cond));
    return list.sort((a, b) => a.hour - b.hour);
  }

  function substitute(p, qty, available, cond) {
    if (!rng.chance(shopping.substituteProbability)) return null;
    const options = byCategory[p.category].filter((o) => o !== p && available(o) >= qty);
    return options.length ? rng.pick(options.map((o) => [o, productWeight(o, cond)])) : null;
  }

  return { dayConditions, customersFor, substitute };
}

export function expectedDailyVisits(config) {
  const { traffic } = config;
  const weatherAdj = 1 - traffic.wetDay.probability * (1 - traffic.wetDay.trafficFactor);
  const meanFactor = traffic.dayOfWeekFactors.reduce((a, b) => a + b, 0) / 7;
  return traffic.baseWeekdayVisits * meanFactor * weatherAdj;
}
