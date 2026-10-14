import { money, num } from "../api.js";
import { Card, Kpi, L, Load, PageHead, Table, useApi, useRunId } from "../ui.jsx";

export default function Declaration() {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/declaration`);
  return (
    <Load state={state}>
      {(d) => (
        <>
          <PageHead title="Model Declaration">
            <p className="muted">
              Generated from this run's frozen configuration (model {d.modelVersion}, seed {d.seed}, created {new Date(d.createdAt).toLocaleString("en-AU")}). Configuration checksum{" "}
              <span className="mono">{d.configSha256.slice(0, 16)}…</span>, verified in <L to="assurance">Assurance</L>.
            </p>
          </PageHead>

          <Card title="Client constraints">
            <div className="kpis">
              <Kpi label="Opening inventory cost" value={money(d.budget.usedCents)} sub={`${Math.round((100 * d.budget.usedCents) / d.budget.capCents)}% of the ${money(d.budget.capCents)} cap`} />
              <Kpi label="Opening operating cash" value={money(d.budget.openingCashCents)} sub="replenishment only" />
              <Kpi label="Products" value={d.products.length} sub={`${d.products.filter((p) => p.perishable).length} perishable`} />
              <Kpi label="Simulation" value="60 days" sub="1-day replenishment lead time" />
            </div>
          </Card>

          {d.sections.map((s) => (
            <Card key={s.title} title={s.title}>
              <ul style={{ paddingLeft: 18, margin: 0 }}>
                {s.points.map((p) => (
                  <li key={p} style={{ marginBottom: 4 }}>
                    {p}
                  </li>
                ))}
              </ul>
            </Card>
          ))}

          <Card
            title="Product catalogue and opening inventory"
            sub="Frozen for this run. Runtime stock is not a product field: it follows from opening stock, sales, replenishment and expiry (see each product's ledger)."
          >
            <Table
              rows={d.products}
              columns={[
                { h: "ID", v: (p) => <L to={`product/${p.id}`} className="mono">{p.id}</L> },
                { h: "Product", v: (p) => p.name },
                { h: "Category", v: (p) => p.categoryLabel },
                { h: "Unit cost", v: (p) => money(p.wholesaleCost, 2), num: true },
                { h: "Price", v: (p) => money(p.retailCost, 2), num: true },
                { h: "Margin", v: (p) => `${Math.round(100 * (1 - p.wholesaleCost / p.retailCost))}%`, num: true },
                { h: "Opening qty", v: (p) => num(p.initialQty), num: true },
                { h: "Opening cost", v: (p) => money(p.openingCostCents), num: true },
                { h: "Shelf life", v: (p) => (p.perishable ? `${p.shelfLifeDays} d` : "—"), num: true },
                { h: "Case", v: (p) => p.caseQty, num: true },
                { h: "Policy", v: (p) => p.policy },
                { h: "Class", v: (p) => p.velocity },
                { h: "Plan /day", v: (p) => num(p.plannedDailyUnits, 1), num: true },
                { h: "True pref.*", v: (p) => num(p.demandFactor, 2), num: true },
              ]}
            />
            <p className="small muted">
              * Hidden simulation variable: true customer preference relative to the plan (1.00 = as planned). Customers shop by it; the opening plan and the Store Brain never see it. Shown
              here so results can be explained.
            </p>
          </Card>
        </>
      )}
    </Load>
  );
}
