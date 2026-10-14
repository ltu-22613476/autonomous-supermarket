import { hour, money, num, pct, signed } from "../api.js";
import { ColumnChart, HBars, LineChart } from "../charts.jsx";
import { Card, Kpi, L, Load, Note, PageHead, Table, useApi, useRunId } from "../ui.jsx";

export default function Business() {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/report`);
  return <Load state={state}>{(d) => <Part1 b={d.business} runId={runId} />}</Load>;
}

function Part1({ b, runId }) {
  const s = b.store;
  const sh = b.shoppers;
  const [wd, we] = sh.weekdayWeekend;
  const busiest = [...sh.hourly].sort((x, y) => y.weekdayAvgCustomers - x.weekdayAvgCustomers)[0];
  const topCat = b.categories[0];
  const bestMargin = [...b.categories].sort((x, y) => y.marginPct - x.marginPct)[0];
  const top = b.products.slice(0, 10);
  const weak = [...b.products].sort((x, y) => x.revenueCents - y.revenueCents).slice(0, 10);
  const top10Share = Math.round((100 * top.reduce((t, p) => t + p.revenueCents, 0)) / s.revenueCents);
  const goDay = (d) => (window.location.hash = `#/run/${runId}/day/${d.x ?? d}`);

  return (
    <>
      <PageHead title="Part 1 · Business performance" question="What happened to the business over the 60 days?" />

      <Card title="Store performance">
        <div className="kpis">
          <Kpi label="Total customers (visits)" value={num(s.customers)} sub={`${num(s.noPurchaseVisits)} left without buying`} />
          <Kpi label="Transactions" value={num(s.transactions)} />
          <Kpi label="Units sold" value={num(s.unitsSold)} />
          <Kpi label="Sales revenue" value={money(s.revenueCents)} to="assurance" sub="reconciled in Part 4" />
          <Kpi label="COGS" value={money(s.cogsCents)} />
          <Kpi label="Gross profit" value={money(s.grossProfitCents)} sub={`${pct(s.grossMarginPct)} margin`} />
          <Kpi label="Expiry write-off" value={money(s.writeoffCents)} sub={`${num(s.writeoffUnits)} units`} to="operations" />
          <Kpi label="Closing operating cash" value={money(s.closingCashCents)} sub={`opening ${money(s.openingCashCents)}`} to={`day/${b.days}`} />
          <Kpi label="Closing inventory value" value={money(s.closingInventoryCents)} sub={`${num(s.closingStockUnits)} units at cost`} to="operations" />
        </div>
        <Note>
          <b>What this means:</b> the store sold {money(s.revenueCents)} at a {pct(s.grossMarginPct)} gross margin, losing {pct((100 * s.writeoffCents) / s.cogsCents)} of COGS to expiry.
          Gross profit is <b>before</b> rent, wages and other overheads, which the client placed outside the model. Cash grew from {money(s.openingCashCents)} to{" "}
          {money(s.closingCashCents)} because replenishment is the only modelled outflow.
        </Note>
      </Card>

      <Card title="Shopper and basket performance">
        <div className="kpis">
          <Kpi label="Average customers per day" value={num(sh.avgCustomersPerDay, 1)} />
          <Kpi label="Average basket size" value={`${num(sh.avgBasketUnits, 2)} units`} />
          <Kpi label="Average transaction value" value={money(sh.avgTransactionCents, 2)} />
        </div>
        <Table
          rows={sh.weekdayWeekend.map((w) => ({ ...w, key: w.dayType }))}
          columns={[
            { h: "Day type", v: (w) => w.dayType },
            { h: "Days", v: (w) => w.days, num: true },
            { h: "Avg customers", v: (w) => num(w.avgCustomers, 1), num: true },
            { h: "Avg revenue", v: (w) => money(w.avgRevenueCents), num: true },
            { h: "Avg basket (units)", v: (w) => num(w.avgBasketUnits, 2), num: true },
            { h: "Avg transaction", v: (w) => money(w.avgTransactionCents, 2), num: true },
          ]}
        />
        <Note>
          <b>What this means:</b> weekends bring {Math.round(100 * (1 - we.avgCustomers / wd.avgCustomers))}% fewer customers than weekdays, but larger baskets (
          {money(we.avgTransactionCents, 2)} vs {money(wd.avgTransactionCents, 2)}): CBD office workers drive weekday volume, residents and visitors shop more per trip at weekends.
        </Note>

        <h3>Customer activity across the 60 days</h3>
        <ColumnChart
          label="Customers per day, weekdays and weekends"
          data={sh.daily.map((d) => ({ x: d.day, y: d.customers, slot: d.is_weekend, d }))}
          legend={[{ label: "Weekday", slot: 0 }, { label: "Weekend", slot: 1 }]}
          xEvery={5}
          yFormat={num}
          tip={({ d }) => [
            `Day ${d.day} · ${d.weekday} ${d.date}`,
            `${num(d.customers)} customers · ${money(d.revenue_cents)}`,
            d.weather === "wet" ? "Wet day" : "Dry day",
            ...(d.event ? [d.event] : []),
            "Click for the Daily Report",
          ]}
          onPick={goDay}
        />
        <h3>Daily revenue and gross profit</h3>
        <LineChart
          label="Daily revenue and gross profit"
          xs={sh.daily.map((d) => d.day)}
          xFormat={(d) => `Day ${d}`}
          xEvery={10}
          yFormat={(c) => money(c)}
          series={[
            { label: "Revenue", values: sh.daily.map((d) => d.revenue_cents) },
            { label: "Gross profit", values: sh.daily.map((d) => d.gross_profit_cents) },
          ]}
          onPick={(i) => goDay(sh.daily[i].day)}
        />
        <Note>
          <b>What this means:</b> trade follows a steady weekly rhythm with no trend: the model has no growth, seasonality or competitor effects. Click any day to open its Daily Report.
        </Note>

        <h3>When customers arrive (average per day)</h3>
        <LineChart
          label="Average customers by hour, weekday vs weekend"
          xs={sh.hourly.map((h) => h.hour)}
          xFormat={hour}
          xEvery={2}
          yFormat={(v) => num(v)}
          series={[
            { label: "Weekday", values: sh.hourly.map((h) => h.weekdayAvgCustomers) },
            { label: "Weekend", values: sh.hourly.map((h) => h.weekendAvgCustomers) },
          ]}
        />
        <Note>
          <b>What this means:</b> the weekday peak is {hour(busiest.hour)} ({num(busiest.weekdayAvgCustomers, 1)} customers on average), with commute and lunch spikes; weekends are flatter.
          Replenishment arrives before opening, so the lunch peak is served from the morning's stock.
        </Note>

        <h3>Shopping missions</h3>
        <Table
          rows={sh.missions.map((m) => ({ ...m, key: m.mission }))}
          columns={[
            { h: "Mission", v: (m) => m.label },
            { h: "Customers", v: (m) => num(m.customers), num: true },
            { h: "Share", v: (m) => pct(m.sharePct), num: true },
            { h: "Avg basket (units)", v: (m) => num(m.avgBasketUnits, 2), num: true },
            { h: "Avg transaction", v: (m) => money(m.avgTransactionCents, 2), num: true },
            { h: "Revenue", v: (m) => money(m.revenueCents), num: true },
          ]}
        />
      </Card>

      <Card title="Product and category performance">
        <div className="grid2" style={{ marginBottom: 12 }}>
          <div>
            <h3>Gross profit by category</h3>
            <HBars rows={[...b.categories].sort((x, y) => y.grossProfitCents - x.grossProfitCents).map((c) => ({ label: c.label, value: c.grossProfitCents, display: money(c.grossProfitCents) }))} />
          </div>
          <div>
            <h3>Revenue by category</h3>
            <HBars rows={b.categories.map((c) => ({ label: c.label, value: c.revenueCents, display: money(c.revenueCents) }))} />
          </div>
        </div>
        <Table
          rows={b.categories.map((c) => ({ ...c, key: c.category }))}
          columns={[
            { h: "Category", v: (c) => c.label },
            { h: "Products", v: (c) => c.products, num: true },
            { h: "Units sold", v: (c) => num(c.units), num: true },
            { h: "Revenue", v: (c) => money(c.revenueCents), num: true },
            { h: "Share", v: (c) => pct(c.revenueSharePct), num: true },
            { h: "Gross profit", v: (c) => money(c.grossProfitCents), num: true },
            { h: "Margin", v: (c) => pct(c.marginPct), num: true },
            { h: "Write-off", v: (c) => money(c.writeoffCents), num: true },
          ]}
        />
        <Note>
          <b>What this means:</b> {topCat.label} is the largest category ({pct(topCat.revenueSharePct)} of revenue); {bestMargin.label} earns the best margin ({pct(bestMargin.marginPct)}).
          The top 10 products deliver {top10Share}% of revenue.
        </Note>

        <div className="grid2">
          <div>
            <h3>Top-selling products (revenue)</h3>
            <ProductTable rows={top} />
          </div>
          <div>
            <h3>Weakest products (revenue)</h3>
            <ProductTable rows={weak} />
          </div>
        </div>
        <Note>
          <b>vs plan</b> = units sold per day as a % of the pre-opening plan (100% = as planned). Low figures mark lines whose real demand was below the plan; see the slow movers in{" "}
          <L to="operations">Part 2</L>.
        </Note>
      </Card>

      <Card title="Notable days" sub="Days whose revenue was 2σ or more from the same-weekday average, plus declared event days, with the recorded cause.">
        <Table
          rows={b.notableDays}
          columns={[
            { h: "Day", v: (d) => <L to={`day/${d.day}`}>Day {d.day}</L> },
            { h: "Date", v: (d) => `${d.weekday} ${d.date}` },
            { h: "Revenue", v: (d) => money(d.revenueCents), num: true },
            { h: "Weekday avg", v: (d) => money(d.weekdayMeanCents), num: true },
            { h: "σ", v: (d) => signed(d.z), num: true },
            { h: "Explanation", v: (d) => d.reasons.join(" · ") },
          ]}
        />
      </Card>
    </>
  );
}

function ProductTable({ rows }) {
  return (
    <Table
      rows={rows}
      columns={[
        { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
        { h: "Units", v: (p) => num(p.units), num: true },
        { h: "Revenue", v: (p) => money(p.revenueCents), num: true },
        { h: "GP", v: (p) => money(p.grossProfitCents), num: true },
        { h: "vs plan", v: (p) => `${p.vsPlanPct}%`, num: true },
      ]}
    />
  );
}
