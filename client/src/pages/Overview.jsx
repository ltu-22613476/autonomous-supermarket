import { money, num, pct } from "../api.js";
import { Card, Kpi, L, Load, PageHead, Status, useApi, useRunId } from "../ui.jsx";

export default function Overview() {
  const runId = useRunId();
  const report = useApi(`/runs/${runId}/report`);
  const findings = useApi(`/runs/${runId}/findings`);
  const assurance = useApi(`/runs/${runId}/assurance`);

  return (
    <>
      <PageHead title="60-Day Commercial Report">
        <p className="muted">
          A small, unstaffed IGA-style store simulated for 60 days, run by a rule-based Store Brain and monitored remotely. Fictional educational scenario.
        </p>
      </PageHead>

      <Load state={report}>
        {({ business: b, operations: o }) => (
          <Card title="Headline results">
            <div className="kpis">
              <Kpi label="Sales revenue" value={money(b.store.revenueCents)} sub={`${num(b.store.transactions)} transactions`} to="report" />
              <Kpi label="Gross profit" value={money(b.store.grossProfitCents)} sub={`${pct(b.store.grossMarginPct)} margin, before overheads`} to="report" />
              <Kpi label="Customers" value={num(b.store.customers)} sub={`${num(b.shoppers.avgCustomersPerDay, 1)} per day`} to="report" />
              <Kpi label="Write-off (expired)" value={money(b.store.writeoffCents)} sub={`${num(b.store.writeoffUnits)} units`} to="operations" />
              <Kpi label="Stockout product-days" value={num(o.stockouts.productDays)} sub={`${num(o.stockouts.lostUnits)} units of demand lost`} to="operations" />
              <Kpi label="Closing operating cash" value={money(b.store.closingCashCents)} sub={`from ${money(b.store.openingCashCents)}`} to={`day/${b.days}`} />
              <Kpi label="Closing inventory" value={money(b.store.closingInventoryCents)} sub={`opening ${money(b.store.openingInventoryCents)}`} to="operations" />
              <Kpi label="Cash-constrained orders" value={num(o.replenishment.constrainedOrders)} sub={`of ${num(o.replenishment.orders)} orders`} to="operations" />
            </div>
          </Card>
        )}
      </Load>

      <div className="grid2">
        <Load state={findings}>
          {(f) => (
            <Card title="What the client should consider next" sub="Three findings from Parts 1 and 2 (full reasoning in Part 3).">
              <ol style={{ paddingLeft: 18, margin: 0 }}>
                {f.findings.map((x) => (
                  <li key={x.id} style={{ marginBottom: 8 }}>
                    <L to="findings">{x.title}</L> <span className="muted small">({x.kind})</span>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </Load>
        <Load state={assurance}>
          {(a) => (
            <Card title="Can the report be trusted?">
              <p>
                <Status status={a.overall} /> <b>{a.summary}</b> on this run's stored history: {a.days.retained}/{a.days.expected} days, {num(a.counts.transactions)} transactions,{" "}
                {num(a.counts.inventoryMovements)} stock movements, {num(a.counts.storeBrainEvents)} Store Brain records.
              </p>
              <p className="small muted">Inventory, revenue and operating-cash reconciliations are recomputed from the raw records each time this page loads.</p>
              <L to="assurance">Open Commercial Assurance →</L>
            </Card>
          )}
        </Load>
      </div>

      <Card title="The report">
        <ul style={{ paddingLeft: 18, margin: 0 }}>
          <li><L to="declaration">Model Declaration</L> — the assumptions that produced this run.</li>
          <li><L to="report">Part 1 · Business performance</L> — what happened to the business over the 60 days?</li>
          <li><L to="operations">Part 2 · Inventory and autonomous operations</L> — what problems occurred, and what did the Store Brain do?</li>
          <li><L to="findings">Part 3 · Commercial diagnosis and recommendations</L> — what should the client consider next?</li>
          <li><L to="assurance">Part 4 · Commercial assurance</L> — can the client trust the report?</li>
          <li><L to="day/1">Daily Reports</L> — any of the 60 days, with stock, sales, Store Brain events, orders and cash.</li>
        </ul>
      </Card>
    </>
  );
}
