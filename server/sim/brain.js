export const EVENT_TYPES = [
  "EXPIRED_REMOVED",
  "SOLD_OUT",
  "LOW_STOCK",
  "NEAR_EXPIRY",
  "SLOW_MOVER",
  "SLOW_MOVER_CLEARED",
  "ADJUST_SAFETY",
  "REORDER",
  "CASH_CONSTRAINED",
  "LOW_CASH",
  "FINAL_DAY_NO_ORDER",
];

const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const r2 = (n) => Math.round(n * 100) / 100;

export function createBrain(config, catalogue) {
  const { brain: rules } = config;
  const window = rules.forecastWindowDays;
  const mem = Object.fromEntries(
    catalogue.map((p) => [
      p.id,
      { history: [], safety: rules.safetyFactor.initial, lastAdjustDay: -Infinity, slow: false },
    ]),
  );

  function forecast(p) {
    const recent = mem[p.id].history.slice(-window);
    const observed = recent.reduce((s, h) => s + h.sold + h.lost, 0);
    return (observed + (window - recent.length) * p.planned_daily_units) / window;
  }

  function adjustSafety(p, day, direction, why, events) {
    const m = mem[p.id];
    const sf = rules.safetyFactor;
    if (day - m.lastAdjustDay < sf.cooldownDays) return;
    const before = m.safety;
    m.safety = r2(direction > 0 ? Math.min(sf.max, before + sf.sellOutStep) : Math.max(sf.min, before - sf.writeOffStep));
    if (m.safety === before) return;
    m.lastAdjustDay = day;
    events.push({
      type: "ADJUST_SAFETY",
      product: p,
      severity: "info",
      message: `Safety factor ${before} → ${m.safety} (${why})`,
      data: { before, after: m.safety, reason: why },
    });
  }

  function onOpen(day, expired) {
    return expired.map(({ product: p, units, cents, lots }) => ({
      type: "EXPIRED_REMOVED",
      product: p,
      severity: "warning",
      message: `${units} × ${p.name} expired and removed from sale (write-off ${money(cents)})`,
      data: { units, writeoffCents: cents, lots, shelfLifeDays: p.shelf_life_days },
    }));
  }

  function review(day, snaps, cashCents, finalDay) {
    const events = [];
    const candidates = [];

    for (const p of catalogue) {
      const s = snaps[p.id];
      const m = mem[p.id];
      m.history.push({ sold: s.sold, lost: s.lost, expired: s.expired });

      const forecastPerDay = forecast(p);
      const usable = s.closing - s.nearExpiry;
      const cover = usable / Math.max(forecastPerDay, 0.01);
      const policy = rules.policies[p.policy_class];
      const soldOut = s.lost > 0 || s.closing === 0;
      const lowStock = !soldOut && cover < policy.lowStockDays;
      const base = { forecastPerDay: r2(forecastPerDay), closing: s.closing, usable, cover: r2(cover), safety: m.safety, policy: p.policy_class };

      if (soldOut) {
        events.push({
          type: "SOLD_OUT",
          product: p,
          severity: p.velocity_class === "A" ? "critical" : "warning",
          message:
            `${p.name} sold out` +
            (s.soldOutHour != null ? ` from ${String(s.soldOutHour).padStart(2, "0")}:00` : "") +
            (s.lost ? `; ${s.lost} unit(s) of demand lost` : ""),
          data: { ...base, soldOutHour: s.soldOutHour, lostUnits: s.lost },
        });
        adjustSafety(p, day, +1, `sold out on day ${day}`, events);
      } else if (lowStock) {
        events.push({
          type: "LOW_STOCK",
          product: p,
          severity: "warning",
          message: `${p.name}: ${usable} usable unit(s) = ${r2(cover)} day(s) of cover (< ${policy.lowStockDays})`,
          data: { ...base, lowStockDays: policy.lowStockDays },
        });
      }

      if (s.nearExpiry > 0) {
        events.push({
          type: "NEAR_EXPIRY",
          product: p,
          severity: "info",
          message: `${s.nearExpiry} × ${p.name} expire at next open (${money(s.nearExpiry * p.wholesale_cost)} at cost); excluded from usable stock`,
          data: { units: s.nearExpiry, valueCents: s.nearExpiry * p.wholesale_cost },
        });
      }

      const sm = rules.slowMover;
      if (p.policy_class === "ambient") {
        if (!m.slow && day >= sm.minDaysElapsed && cover > sm.coverDaysThreshold) {
          m.slow = true;
          events.push({
            type: "SLOW_MOVER",
            product: p,
            severity: "warning",
            message: `${p.name}: ${usable} units = ${r2(cover)} days of cover at observed demand (> ${sm.coverDaysThreshold}). Order-up-to cut to ${sm.slowOrderUpToDays} days; review for markdown or delisting`,
            data: { ...base, threshold: sm.coverDaysThreshold, response: `orderUpToDays ${policy.orderUpToDays} → ${sm.slowOrderUpToDays}` },
          });
        } else if (m.slow && cover < sm.clearBelowCoverDays) {
          m.slow = false;
          events.push({
            type: "SLOW_MOVER_CLEARED",
            product: p,
            severity: "info",
            message: `${p.name}: cover back to ${r2(cover)} days (< ${sm.clearBelowCoverDays}); normal order-up-to restored`,
            data: base,
          });
        }
      } else if (day >= window) {
        const recent = m.history.slice(-window);
        const exp = recent.reduce((t, h) => t + h.expired, 0);
        const sold = recent.reduce((t, h) => t + h.sold, 0);
        const rate = exp / Math.max(1, exp + sold);
        if (rate > sm.perishableWriteOffRate && day - m.lastAdjustDay >= rules.safetyFactor.cooldownDays) {
          events.push({
            type: "SLOW_MOVER",
            product: p,
            severity: "warning",
            message: `${p.name}: ${Math.round(rate * 100)}% of units written off over ${window} days (> ${sm.perishableWriteOffRate * 100}%). Ordering less`,
            data: { ...base, expired7: exp, sold7: sold, writeOffRate: r2(rate), response: "safety factor lowered" },
          });
          adjustSafety(p, day, -1, `${Math.round(rate * 100)}% write-off rate`, events);
        }
      }

      const days = p.perishable
        ? Math.min(policy.orderUpToDays, p.shelf_life_days)
        : m.slow
          ? sm.slowOrderUpToDays
          : policy.orderUpToDays;
      const due = p.policy_class === "shortLife" || soldOut || cover < policy.reorderPointDays;
      const target = Math.ceil(forecastPerDay * days * m.safety);
      const need = target - usable;
      if (due && need > 0) {
        const qty = Math.ceil(need / p.case_qty) * p.case_qty;
        const priority =
          soldOut && p.velocity_class === "A"
            ? rules.priority.soldOutA
            : (soldOut || lowStock) && p.perishable
              ? rules.priority.lowStockPerishable
              : soldOut || lowStock
                ? rules.priority.lowStockOther
                : rules.priority.topUp;
        candidates.push({
          product: p,
          qty,
          priority,
          gpPerDay: forecastPerDay * (p.retail_cost - p.wholesale_cost),
          reason: soldOut ? "sold out" : lowStock ? "low stock" : p.policy_class === "shortLife" ? "daily fresh top-up" : "below reorder point",
          data: { ...base, targetDays: days, targetUnits: target, need, caseQty: p.case_qty, slow: m.slow },
        });
      }
    }

    if (finalDay) {
      events.push({
        type: "FINAL_DAY_NO_ORDER",
        product: null,
        severity: "info",
        message: `Day ${day} is the last simulated day: no orders placed (${candidates.length} product(s) would otherwise have been reordered)`,
        data: { wouldOrder: candidates.length, wouldCostCents: candidates.reduce((s, c) => s + c.qty * c.product.wholesale_cost, 0) },
      });
      return { events, orders: [] };
    }

    candidates.sort((a, b) => a.priority - b.priority || b.gpPerDay - a.gpPerDay);
    const orders = [];
    let cash = cashCents;
    for (const c of candidates) {
      const p = c.product;
      const affordableCases = Math.floor(cash / (p.case_qty * p.wholesale_cost));
      const approved = Math.min(c.qty, affordableCases * p.case_qty);
      const cost = approved * p.wholesale_cost;
      const order = {
        product: p,
        requested_qty: c.qty,
        approved_qty: approved,
        wholesale_cost: p.wholesale_cost,
        cost_cents: cost,
        cash_before_cents: cash,
        cash_after_cents: cash - cost,
        reason: c.reason,
        constrained: approved < c.qty ? 1 : 0,
      };
      cash -= cost;
      orders.push(order);
      const data = { ...c.data, priority: c.priority, requested: c.qty, approved };
      if (approved > 0) {
        events.push({
          type: "REORDER",
          product: p,
          severity: "info",
          message: `Ordered ${approved} × ${p.name} (${money(cost)}) — ${c.reason}; forecast ${c.data.forecastPerDay}/day, target ${c.data.targetUnits}, usable ${c.data.usable}`,
          data,
          order,
        });
      }
      if (order.constrained) {
        events.push({
          type: "CASH_CONSTRAINED",
          product: p,
          severity: "critical",
          message: `${p.name}: wanted ${c.qty}, approved ${approved} — only ${money(order.cash_before_cents)} cash available`,
          data,
          order,
        });
      }
      for (const e of events) {
        if (e.product === p && (e.type === "SOLD_OUT" || e.type === "LOW_STOCK") && !e.order) e.order = order;
      }
    }

    if (cash < rules.lowCashThresholdCents) {
      events.push({
        type: "LOW_CASH",
        product: null,
        severity: "critical",
        message: `Cash after orders is ${money(cash)} (< ${money(rules.lowCashThresholdCents)})`,
        data: { cashAfterCents: cash, thresholdCents: rules.lowCashThresholdCents },
      });
    }
    return { events, orders };
  }

  return { onOpen, review, forecast };
}
