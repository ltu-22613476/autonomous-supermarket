import { money, num, pct } from "../api.js";
import { ColumnChart, HBars, LineChart } from "../charts.jsx";
import { Card, EVENT_INFO, Kpi, L, Load, Note, PageHead, Table, useApi, useRunId } from "../ui.jsx";

export default function Operations() {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/report`);
  return <Load state={state}>{(d) => <Part2 o={d.operations} runId={runId} />}</Load>;
}

function Part2({ o, runId }) {
  const count = Object.fromEntries(o.events.map((e) => [e.type, e.count]));
  const r = o.replenishment;
  const worstWriteoff = o.writeoff.byProduct[0];
  const ambientSlow = o.slowMovers.filter((s) => s.policy === "ambient");
  const lostShare = (100 * o.stockouts.lostUnits) / Math.max(1, o.stockouts.lostUnits + o.replenishment.units);
  const goDay = (day) => (window.location.hash = `#/run/${runId}/day/${day}`);

  return (
    <>
      <PageHead title="Part 2 · Inventory and autonomous operations" question="What operational problems occurred, and what did the Store Brain do?" />

      <Card title="Inventory health">
        <div className="kpis">
          <Kpi label="Stockout product-days" value={num(o.stockouts.productDays)} sub={`${num(o.stockouts.lostUnits)} units lost · ${money(o.stockouts.lostRevenueCents)}`} />
          <Kpi label="Low-stock events" value={num(o.lowStock.events)} />
          <Kpi label="Expired / written off" value={`${num(o.writeoff.units)} units`} sub={money(o.writeoff.cents) + " at cost"} />
          <Kpi label="Near-expiry warnings" value={num(o.writeoff.nearExpiryWarnings)} />
          <Kpi label="Slow-moving products" value={num(o.slowMovers.length)} sub={`${ambientSlow.length} shelf-stable, ${o.slowMovers.length - ambientSlow.length} perishable`} />
          <Kpi label="Replenishment" value={money(r.spendCents)} sub={`${num(r.orders)} orders · ${num(r.units)} units`} />
          <Kpi label="Cash-constrained orders" value={num(r.constrainedOrders)} sub={`${num(r.unitsCutByCash)} units cut`} />
          <Kpi label="Closing inventory" value={money(o.inventory.closingCents)} sub={`opening ${money(o.inventory.openingCents)}`} />
        </div>
        <Note>
          <b>What this means:</b> {lostShare < 1 ? "availability was high" : "stockouts were material"} ({num(o.stockouts.lostUnits)} units of demand lost over 60 days), and the main operational cost was expiry of short-life
          fresh food ({money(o.writeoff.cents)}, led by {worstWriteoff ? <L to={`product/${worstWriteoff.id}`}>{worstWriteoff.name}</L> : "none"}). Replenishment was{" "}
          {r.constrainedOrders ? <b>constrained by cash {r.constrainedOrders} time(s)</b> : <b>never constrained by cash</b>}.
        </Note>
      </Card>

      <Card title="Store Brain activity" sub="Every condition the Store Brain can raise, with its count in this run (0 shown when it did not occur).">
        <Table
          rows={o.events.map((e) => ({ ...e, key: e.type }))}
          columns={[
            { h: "Event", v: (e) => <span className="mono">{e.type}</span> },
            { h: "Meaning", v: (e) => EVENT_INFO[e.type] },
            { h: "Count", v: (e) => num(e.count), num: true },
            { h: "Products", v: (e) => num(e.products), num: true },
          ]}
        />
        <Note>
          <b>What this means:</b> the Brain placed {num(count.REORDER)} orders, each recorded with the inputs behind it. Each of the {num(count.SOLD_OUT)} sell-outs and{" "}
          {num(count.LOW_STOCK)} low-stock alerts links to the order placed in response, where one was placed. It adapted safety factors {num(count.ADJUST_SAFETY)} times and placed no order on the final day.
        </Note>
      </Card>

      <Card title="Material cases: condition → action → outcome" sub="The most significant problems, traced from what the Store Brain detected to what it did and what happened next.">
        <Table
          rows={o.cases.map((c, i) => ({ ...c, key: i }))}
          columns={[
            { h: "Case", v: (c) => <b>{c.kind}</b> },
            { h: "Product", v: (c) => <L to={`product/${c.productId}`}>{c.product}</L> },
            { h: "Condition detected", v: (c) => (c.day ? <><L to={`day/${c.day}`}>Day {c.day}</L>: {c.condition}</> : c.condition) },
            { h: "Action taken", v: (c) => c.action },
            { h: "Recorded outcome", v: (c) => c.outcome },
          ]}
        />
      </Card>

      <div className="grid2">
        <Card title="Stockouts and lost demand">
          <Table
            rows={o.stockouts.products.slice(0, 12)}
            columns={[
              { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
              { h: "Class", v: (p) => p.velocity },
              { h: "Sold-out days", v: (p) => p.soldOutDays, num: true },
              { h: "Lost units", v: (p) => num(p.lostUnits), num: true },
              { h: "Lost revenue", v: (p) => money(p.lostRevenueCents), num: true },
            ]}
          />
          <Note>
            Lost demand counts only customers who could not buy the item <b>or</b> a substitute. {o.stockouts.products[0] && <>
              <L to={`product/${o.stockouts.products[0].id}`}>{o.stockouts.products[0].name}</L> accounts for{" "}
              {Math.round((100 * o.stockouts.products[0].lostUnits) / Math.max(1, o.stockouts.lostUnits))}% of lost units.</>}
          </Note>
        </Card>
        <Card title="Low-stock alerts by product">
          <Table
            rows={o.lowStock.products.slice(0, 12)}
            columns={[
              { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
              { h: "Alerts", v: (p) => p.n, num: true },
            ]}
          />
          <Note>Low stock means cover fell below each product type's normal operating level. Each alert links to the order placed in response; open the day to see it.</Note>
        </Card>
      </div>

      <Card title="Expiry and write-off">
        <div className="grid2">
          <div>
            <h3>Write-off value by category</h3>
            <HBars rows={o.writeoff.byCategory.map((c) => ({ label: c.label, value: c.cents, display: `${money(c.cents)} (${pct(c.ratePct)} of units)` }))} />
          </div>
          <div>
            <h3>Top written-off products</h3>
            <Table
              rows={o.writeoff.byProduct.slice(0, 8)}
              columns={[
                { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
                { h: "Units", v: (p) => num(p.units), num: true },
                { h: "Value", v: (p) => money(p.cents), num: true },
                { h: "Rate", v: (p) => pct(p.ratePct), num: true },
              ]}
            />
          </div>
        </div>
        <Note>
          <b>What this means:</b> write-off sits in the short shelf-life lines listed here. "Rate" is units expired ÷ (sold + expired). See Part 3, finding 1, for the
          diagnosis.
        </Note>
      </Card>

      <Card title="Slow-moving products" sub="Shelf-stable lines with stock above 20 days of observed demand, and perishables writing off more than 25% of units.">
        <Table
          rows={o.slowMovers}
          columns={[
            { h: "Product", v: (s) => <L to={`product/${s.id}`}>{s.name}</L> },
            { h: "Condition", v: (s) => s.kind },
            { h: "First flagged", v: (s) => <L to={`day/${s.firstDay}`}>Day {s.firstDay}</L> },
            { h: "Flags", v: (s) => s.flags, num: true },
            { h: "Cleared", v: (s) => (s.clearedDay ? `Day ${s.clearedDay}` : s.policy === "ambient" ? "still flagged" : "—") },
            { h: "vs plan", v: (s) => `${s.vsPlanPct}%`, num: true },
            { h: "Closing stock", v: (s) => num(s.closingUnits), num: true },
            { h: "Cover (days)", v: (s) => num(s.closingCoverDays, 1), num: true },
          ]}
        />
        <Note>
          <b>Response:</b> shelf-stable slow movers have their order-up-to cut from 10 to 5 days until cover falls back; perishable slow movers have their safety factor lowered so
          orders shrink.
        </Note>
      </Card>

      <Card title="Replenishment and cash">
        <h3>Replenishment spend per day</h3>
        <ColumnChart
          label="Replenishment spend per day"
          data={r.daily.map((d) => ({ x: d.day, y: d.spendCents, d }))}
          xEvery={5}
          yFormat={(c) => money(c)}
          tip={({ d }) => [`Day ${d.day}`, `${num(d.orders)} orders · ${num(d.units)} units`, money(d.spendCents), "Click for the Daily Report"]}
          onPick={(d) => goDay(d.x)}
        />
        <h3>Closing operating cash</h3>
        <LineChart
          label="Closing operating cash by day"
          xs={r.daily.map((d) => d.day)}
          xFormat={(d) => `Day ${d}`}
          xEvery={10}
          yFormat={(c) => money(c)}
          series={[{ label: "Closing cash", values: r.daily.map((d) => d.closing_cash_cents) }]}
          onPick={(i) => goDay(r.daily[i].day)}
        />
        <div className="kpis">
          <Kpi label="Opening cash" value={money(o.cash.openingCents)} />
          <Kpi label="+ Sales revenue" value={money(o.cash.revenueCents)} />
          <Kpi label="− Replenishment" value={money(o.cash.replenishmentCents)} />
          <Kpi label="= Closing cash" value={money(o.cash.closingCents)} to="assurance" sub="reconciled in Part 4" />
          <Kpi label="Lowest closing cash" value={money(o.cash.minCents)} sub={`day ${o.cash.minDay}`} to={`day/${o.cash.minDay}`} />
          <Kpi label="Low-cash warnings" value={num(o.cash.lowCashEvents)} />
        </div>
        <Table
          rows={r.byCategory.map((c) => ({ ...c, key: c.category }))}
          columns={[
            { h: "Category", v: (c) => c.label },
            { h: "Orders", v: (c) => num(c.orders), num: true },
            { h: "Units", v: (c) => num(c.units), num: true },
            { h: "Spend", v: (c) => money(c.spendCents), num: true },
          ]}
        />
        {r.constrained.length > 0 && (
          <>
            <h3>Orders cut back by cash</h3>
            <Table
              rows={r.constrained.map((c) => ({ ...c, key: c.order_id }))}
              columns={[
                { h: "Day", v: (c) => <L to={`day/${c.day}`}>Day {c.day}</L> },
                { h: "Product", v: (c) => <L to={`product/${c.id}`}>{c.name}</L> },
                { h: "Requested", v: (c) => c.requested_qty, num: true },
                { h: "Approved", v: (c) => c.approved_qty, num: true },
                { h: "Cash available", v: (c) => money(c.cash_before_cents), num: true },
              ]}
            />
          </>
        )}
        <Note>
          <b>What this means:</b> after the first days (opening stock covered most shelf-stable lines), daily orders track daily sales. Cash{" "}
          {r.constrainedOrders ? "limited some orders" : "never limited an order"}: the lowest closing balance was {money(o.cash.minCents)}. The rising balance excludes overheads.
        </Note>
      </Card>

      <div className="grid2">
        <Card title="Closing inventory position (day 60)">
          <Table
            rows={o.inventory.byCategory.map((c) => ({ ...c, key: c.category }))}
            columns={[
              { h: "Category", v: (c) => c.label },
              { h: "Units", v: (c) => num(c.units), num: true },
              { h: "Value at cost", v: (c) => money(c.valueCents), num: true },
            ]}
          />
          <h3>Largest holdings</h3>
          <Table
            rows={o.inventory.topProducts}
            columns={[
              { h: "Product", v: (p) => <L to={`product/${p.id}`}>{p.name}</L> },
              { h: "Units", v: (p) => num(p.closingUnits), num: true },
              { h: "Value", v: (p) => money(p.valueCents), num: true },
              { h: "Cover (days)", v: (p) => num(p.coverDays, 1), num: true },
            ]}
          />
          <Note>Cover = closing units ÷ average daily sales over the last 7 days.</Note>
        </Card>
        <Card title="Safety-factor adaptation" sub="How often the Brain raised (after sell-outs) or cut (after write-off) each product's ordering buffer.">
          <Table
            rows={o.safety}
            columns={[
              { h: "Product", v: (s) => <L to={`product/${s.id}`}>{s.name}</L> },
              { h: "Raised", v: (s) => s.ups, num: true },
              { h: "Cut", v: (s) => s.downs, num: true },
              { h: "Final", v: (s) => num(s.final, 1), num: true },
            ]}
          />
          <Note>Products raised and cut repeatedly are oscillating between sell-outs and waste: the flat 7-day forecast cannot follow the weekly pattern (Part 3, finding 1).</Note>
        </Card>
      </div>
    </>
  );
}
