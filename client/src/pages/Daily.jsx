import { useState } from "react";
import { hour, money, num } from "../api.js";
import { ColumnChart } from "../charts.jsx";
import { Card, Kpi, L, Load, Note, PageHead, Severity, Table, useApi, useRunId } from "../ui.jsx";

export default function Daily({ day, lastDay }) {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/days/${day}`);
  const go = (d) => (window.location.hash = `#/run/${runId}/day/${d}`);

  return (
    <>
      <PageHead title={`Daily Report · Day ${day}`}>
        <div className="controls">
          <button onClick={() => go(day - 1)} disabled={day <= 1}>
            ← Day {day - 1}
          </button>
          <select value={day} onChange={(e) => go(e.target.value)} aria-label="Choose a day">
            {Array.from({ length: lastDay }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                Day {d}
              </option>
            ))}
          </select>
          <button onClick={() => go(day + 1)} disabled={day >= lastDay}>
            Day {day + 1} →
          </button>
        </div>
      </PageHead>
      <Load state={state}>{(d) => <Day d={d} />}</Load>
    </>
  );
}

function Day({ d }) {
  const r = d.day;
  const [onlyActive, setOnlyActive] = useState(true);
  const active = d.products.filter((p) => p.received || p.expired || p.lost_demand || p.near_expiry_units || p.closing === 0);
  const shown = onlyActive ? active : d.products;
  const spend = d.ordersPlaced.reduce((s, o) => s + o.cost_cents, 0);

  return (
    <>
      <Card>
        <p style={{ marginTop: 0 }}>
          <b>
            {r.weekday} {r.date}
          </b>{" "}
          · {r.is_weekend ? "weekend" : "weekday"} · {r.weather === "wet" ? "wet day" : "dry day"}
          {r.event && <> · <b>{r.event}</b></>}
        </p>
        <div className="kpis">
          <Kpi label="Customers" value={num(r.customers)} sub={`${num(r.customers - r.transactions)} left without buying`} />
          <Kpi label="Transactions" value={num(r.transactions)} sub={<L to={`transactions?day=${r.day}`}>view all →</L>} />
          <Kpi label="Revenue" value={money(r.revenue_cents, 2)} />
          <Kpi label="Gross profit" value={money(d.grossProfitCents, 2)} />
          <Kpi label="Average transaction" value={money(d.avgTransactionCents, 2)} sub={`${num(d.avgBasketUnits, 2)} units`} />
          <Kpi label="Units sold" value={num(r.units_sold)} />
          <Kpi label="Write-off (expired at open)" value={money(r.writeoff_cents, 2)} sub={`${num(r.writeoff_units)} units`} />
          <Kpi label="Demand lost (sold out)" value={`${num(r.lost_units)} units`} />
        </div>
      </Card>

      <div className="grid2">
        <Card title="Operating cash">
          <div className="kpis">
            <Kpi label="Opening" value={money(r.opening_cash_cents, 2)} />
            <Kpi label="+ Sales" value={money(r.revenue_cents, 2)} />
            <Kpi label="− Replenishment" value={money(r.replenishment_spend_cents, 2)} />
            <Kpi label="= Closing" value={money(r.closing_cash_cents, 2)} />
          </div>
          <Table
            rows={d.cashLedger.map((c) => ({ ...c, key: c.seq }))}
            columns={[
              { h: "#", v: (c) => c.seq, num: true },
              { h: "Entry", v: (c) => c.type },
              { h: "Amount", v: (c) => money(c.amount_cents, 2), num: true },
              { h: "Balance", v: (c) => money(c.balance_after_cents, 2), num: true },
              { h: "Ref", v: (c) => (c.type === "ORDER" ? `order #${c.ref}` : "") },
            ]}
          />
        </Card>
        <Card title="Customers by hour">
          <ColumnChart
            label="Customers by hour"
            data={d.hourly.map((h) => ({ x: h.hour, y: h.customers, h }))}
            xFormat={(x) => String(x).padStart(2, "0")}
            xEvery={2}
            yFormat={num}
            tip={({ h }) => [hour(h.hour), `${num(h.customers)} customers`, `${num(h.transactions)} transactions`, money(h.revenueCents, 2)]}
          />
          <Table
            rows={d.missions.map((m) => ({ ...m, key: m.mission }))}
            columns={[
              { h: "Mission", v: (m) => m.label },
              { h: "Customers", v: (m) => num(m.customers), num: true },
              { h: "Revenue", v: (m) => money(m.revenueCents, 2), num: true },
            ]}
          />
        </Card>
      </div>

      <Card title="Store Brain events" sub="Open: expiry removal before customers. Close: review of the day's closing state. Each event stores the figures that triggered it.">
        <Table
          rows={d.events.map((e) => ({ ...e, key: e.event_id }))}
          columns={[
            { h: "Phase", v: (e) => e.phase },
            { h: "Event", v: (e) => <span className="mono">{e.type}</span> },
            { h: "Severity", v: (e) => <Severity level={e.severity} /> },
            { h: "Product", v: (e) => (e.product_id ? <L to={`product/${e.product_id}`}>{e.product}</L> : "—") },
            { h: "What the Brain recorded", v: (e) => e.message },
            { h: "Action", v: (e) => (e.order_id ? `order #${e.order_id}` : "") },
            {
              h: "Inputs",
              v: (e) => (
                <details>
                  <summary>data</summary>
                  <code className="small">{Object.entries(e.data).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join(" · ")}</code>
                </details>
              ),
            },
          ]}
        />
      </Card>

      <div className="grid2">
        <Card title={`Orders placed at close (${d.ordersPlaced.length}, ${money(spend, 2)})`} sub={r.day === d.lastDay ? "Final day: no orders, nothing could arrive." : `Paid now; arrive before opening on day ${r.day + 1}.`}>
          <Table
            rows={d.ordersPlaced.map((o) => ({ ...o, key: o.order_id }))}
            columns={[
              { h: "#", v: (o) => o.order_id, num: true },
              { h: "Product", v: (o) => <L to={`product/${o.product_id}`}>{o.name}</L> },
              { h: "Reason", v: (o) => o.reason },
              { h: "Qty", v: (o) => (o.constrained ? `${o.approved_qty} of ${o.requested_qty}` : o.approved_qty), num: true },
              { h: "Cost", v: (o) => money(o.cost_cents, 2), num: true },
              { h: "Cash after", v: (o) => money(o.cash_after_cents, 2), num: true },
            ]}
          />
        </Card>
        <Card title={`Orders received at opening (${d.ordersReceived.length})`} sub={r.day > 1 ? `Placed at the close of day ${r.day - 1}.` : "Day 1 opens with the opening inventory."}>
          <Table
            rows={d.ordersReceived.map((o) => ({ ...o, key: o.order_id }))}
            columns={[
              { h: "#", v: (o) => o.order_id, num: true },
              { h: "Product", v: (o) => <L to={`product/${o.product_id}`}>{o.name}</L> },
              { h: "Units", v: (o) => o.approved_qty, num: true },
              { h: "Cost", v: (o) => money(o.cost_cents, 2), num: true },
            ]}
          />
        </Card>
      </div>

      <Card title="Stock movements by product" sub="Opening + received − expired − sold = closing, for every product.">
        <label className="small">
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /> Only products with a delivery, expiry, sell-out or near-expiry today (
          {active.length} of {d.products.length})
        </label>
        <Table
          rows={shown}
          rowClass={(p) => (p.lost_demand || p.closing === 0 ? "hl" : undefined)}
          columns={[
            { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
            { h: "Opening", v: (p) => num(p.opening), num: true },
            { h: "Received", v: (p) => num(p.received), num: true },
            { h: "Expired", v: (p) => num(p.expired), num: true },
            { h: "Sold", v: (p) => num(p.sold), num: true },
            { h: "Closing", v: (p) => num(p.closing), num: true },
            { h: "Lost", v: (p) => num(p.lost_demand), num: true },
            { h: "Sold out from", v: (p) => (p.sold_out_hour != null ? hour(p.sold_out_hour) : ""), num: true },
            { h: "Expires next open", v: (p) => (p.near_expiry_units ? num(p.near_expiry_units) : ""), num: true },
            { h: "Revenue", v: (p) => money(p.revenueCents, 2), num: true },
          ]}
        />
        <Note>Highlighted rows sold out. Every figure here is reconciled against the stock-movement ledger in <L to="assurance">Part 4</L>.</Note>
      </Card>
    </>
  );
}
