import { hour, money, num } from "../api.js";
import { LineChart } from "../charts.jsx";
import { Card, Kpi, L, Load, Note, PageHead, Severity, Table, useApi, useRunId } from "../ui.jsx";

export default function Product({ productId }) {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/products/${encodeURIComponent(productId)}`);
  return <Load state={state}>{(d) => <Ledger d={d} runId={runId} />}</Load>;
}

function Ledger({ d, runId }) {
  const p = d.product;
  const sum = (k) => d.days.reduce((s, x) => s + x[k], 0);
  const sold = sum("sold");
  const expired = sum("expired");
  const soldOutDays = d.days.filter((x) => x.lost_demand > 0 || x.closing === 0).length;

  return (
    <>
      <PageHead title={p.name}>
        <p className="muted">
          <span className="mono">{p.product_id}</span> · {p.categoryLabel} · cost {money(p.wholesale_cost, 2)} · price {money(p.retail_cost, 2)} ·{" "}
          {p.perishable ? `perishable, ${p.shelf_life_days}-day shelf life` : "shelf-stable"} · case of {p.case_qty} · policy <b>{p.policy_class}</b> · class {p.velocity_class} · plan{" "}
          {num(p.planned_daily_units, 1)}/day · <L to={`transactions?product=${p.product_id}`}>transactions →</L>
        </p>
      </PageHead>

      <Card>
        <div className="kpis">
          <Kpi label="Opening stock" value={num(p.initial_qty)} />
          <Kpi label="Units sold" value={num(sold)} sub={`${num(sold / d.days.length, 1)}/day vs plan ${num(p.planned_daily_units, 1)}`} />
          <Kpi label="Revenue" value={money(sum("revenueCents"))} />
          <Kpi label="Received" value={num(sum("received"))} sub={`${d.orders.filter((o) => o.approved_qty > 0).length} orders`} />
          <Kpi label="Expired" value={num(expired)} sub={money(expired * p.wholesale_cost, 2)} />
          <Kpi label="Sold-out days" value={num(soldOutDays)} sub={`${num(sum("lost_demand"))} units lost`} />
          <Kpi label="Closing stock (day 60)" value={num(d.days.at(-1).closing)} />
        </div>
        <h3>Stock and sales by day</h3>
        <LineChart
          label="Closing stock and units sold per day"
          xs={d.days.map((x) => x.day)}
          xFormat={(x) => `Day ${x}`}
          xEvery={10}
          yFormat={num}
          series={[
            { label: "Closing stock", values: d.days.map((x) => x.closing) },
            { label: "Units sold", values: d.days.map((x) => x.sold) },
          ]}
          onPick={(i) => (window.location.hash = `#/run/${runId}/day/${d.days[i].day}`)}
        />
        <Note>Click a day on the chart to open its Daily Report.</Note>
      </Card>

      <Card title="Store Brain events for this product">
        <Table
          rows={d.events.map((e) => ({ ...e, key: e.event_id }))}
          columns={[
            { h: "Day", v: (e) => <L to={`day/${e.day}`}>Day {e.day}</L> },
            { h: "Event", v: (e) => <span className="mono">{e.type}</span> },
            { h: "Severity", v: (e) => <Severity level={e.severity} /> },
            { h: "What the Brain recorded", v: (e) => e.message },
            { h: "Action", v: (e) => (e.order_id ? `order #${e.order_id}` : "") },
          ]}
        />
      </Card>

      <Card title="Daily stock ledger" sub="Opening + received − expired − sold = closing; closing becomes the next day's opening.">
        <Table
          rows={d.days.map((x) => ({ ...x, key: x.day }))}
          rowClass={(x) => (x.lost_demand || x.closing === 0 ? "hl" : undefined)}
          columns={[
            { h: "Day", v: (x) => <L to={`day/${x.day}`}>Day {x.day}</L> },
            { h: "", v: (x) => `${x.weekday}${x.weather === "wet" ? " · wet" : ""}` },
            { h: "Opening", v: (x) => num(x.opening), num: true },
            { h: "Received", v: (x) => num(x.received), num: true },
            { h: "Expired", v: (x) => num(x.expired), num: true },
            { h: "Sold", v: (x) => num(x.sold), num: true },
            { h: "Closing", v: (x) => num(x.closing), num: true },
            { h: "Lost", v: (x) => num(x.lost_demand), num: true },
            { h: "Sold out from", v: (x) => (x.sold_out_hour != null ? hour(x.sold_out_hour) : ""), num: true },
            { h: "Revenue", v: (x) => money(x.revenueCents, 2), num: true },
          ]}
        />
      </Card>

      <div className="grid2">
        <Card title="Stock lots" sub="Each delivery is a lot. Sales use the oldest lot first; expired lots are removed at opening on their expiry day.">
          <Table
            rows={d.lots.map((l) => ({ ...l, key: l.lot_id }))}
            columns={[
              { h: "Lot", v: (l) => l.lot_id, num: true },
              { h: "Source", v: (l) => (l.source === "ORDER" ? `order #${l.order_id}` : "opening") },
              { h: "Received", v: (l) => <L to={`day/${l.received_day}`}>Day {l.received_day}</L> },
              { h: "Expires", v: (l) => (l.expiry_day ? `Day ${l.expiry_day}` : "—") },
              { h: "Qty", v: (l) => num(l.qty_received), num: true },
              { h: "Sold", v: (l) => num(l.sold), num: true },
              { h: "Expired", v: (l) => num(l.expired), num: true },
              { h: "Remaining", v: (l) => num(l.remaining), num: true },
            ]}
          />
        </Card>
        <Card title="Replenishment orders">
          <Table
            rows={d.orders.map((o) => ({ ...o, key: o.order_id }))}
            columns={[
              { h: "#", v: (o) => o.order_id, num: true },
              { h: "Placed", v: (o) => <L to={`day/${o.day_placed}`}>Day {o.day_placed}</L> },
              { h: "Reason", v: (o) => o.reason },
              { h: "Qty", v: (o) => (o.constrained ? `${o.approved_qty} of ${o.requested_qty}` : o.approved_qty), num: true },
              { h: "Cost", v: (o) => money(o.cost_cents, 2), num: true },
              { h: "Cash before", v: (o) => money(o.cash_before_cents), num: true },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
