import { money, num } from "../api.js";
import { Card, Kpi, L, Load, PageHead, Status, Table, useApi, useRunId } from "../ui.jsx";

const AREAS = [
  ["completeness", "History completeness"],
  ["inventory", "Inventory reconciliation"],
  ["revenue", "Revenue reconciliation"],
  ["cash", "Operating-cash reconciliation"],
];
const label = (k) => k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
const MONEY_CHECKS = new Set([9, 10, 12, 14, 15]);
const show = (id, v) => (MONEY_CHECKS.has(id) && typeof v === "string" ? v.replace(/\b\d+\b/g, (n) => money(Number(n), 2)) : v);

export default function Assurance() {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/assurance`);
  return (
    <>
      <PageHead title="Part 4 · Commercial assurance" question="Can the client trust the report?">
        <p className="muted small">
          Every check below is recomputed from the raw stored history each time this page loads, and compared with what the run recorded.
        </p>
      </PageHead>
      <Load state={state}>
        {(a) => (
          <>
            <Card>
              <h2>
                <Status status={a.overall} /> {a.summary}
              </h2>
              <p>
                Run <span className="mono">{a.runId}</span> · status <b>{a.status}</b> · <b>{a.days.retained}/{a.days.expected}</b> days retained.{" "}
                {a.exceptions.length ? (
                  <b className="fail">Integrity failures: {a.exceptions.map((e) => `#${e.id} ${e.name}`).join("; ")}.</b>
                ) : (
                  "No integrity failures or unexplained exceptions."
                )}
              </p>
              <h3>Records retained for audit</h3>
              <div className="kpis">
                {Object.entries(a.counts).map(([k, v]) => (
                  <Kpi key={k} label={label(k)} value={num(v)} />
                ))}
              </div>
            </Card>

            {AREAS.map(([area, title]) => (
              <Card key={area} title={title}>
                {a.checks
                  .filter((c) => c.area === area)
                  .map((c) => (
                    <div key={c.id} style={{ padding: "8px 0", borderTop: "1px solid var(--grid)" }}>
                      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                        <Status status={c.status} />
                        <b>
                          #{c.id} {c.name}
                        </b>
                      </div>
                      <p className="small muted" style={{ margin: "2px 0" }}>
                        {c.rule}
                      </p>
                      <p className="small" style={{ margin: 0 }}>
                        Expected <span className="mono">{show(c.id, c.expected)}</span> · recorded <span className="mono">{show(c.id, c.actual)}</span>
                      </p>
                      {c.failureCount > 0 && (
                        <details open>
                          <summary>
                            {c.failureCount} contradicting record(s){c.failureCount > c.failures.length ? ` (first ${c.failures.length})` : ""}
                          </summary>
                          <pre className="mono small" style={{ whiteSpace: "pre-wrap" }}>
                            {c.failures.map((f) => JSON.stringify(f)).join("\n")}
                          </pre>
                        </details>
                      )}
                    </div>
                  ))}
              </Card>
            ))}

            <Card
              title="Business exceptions (not integrity failures)"
              sub="Legitimate simulated outcomes. They are recorded correctly and analysed in Parts 2 and 3; they do not make the history untrustworthy."
            >
              <Table
                rows={[
                  ["Stockout product-days", num(a.business.stockoutProductDays), "operations"],
                  ["Units of demand lost", num(a.business.lostUnits), "operations"],
                  ["Units expired / written off", `${num(a.business.writeoffUnits)} (${money(a.business.writeoffCents)})`, "operations"],
                  ["Products flagged slow-moving", num(a.business.slowMoverProducts), "operations"],
                  ["Cash-constrained orders", num(a.business.cashConstrainedOrders), "operations"],
                  ["Low-cash warnings", num(a.business.lowCashEvents), "operations"],
                ].map(([k, v, to]) => ({ key: k, k, v, to }))}
                columns={[
                  { h: "Outcome", v: (r) => r.k },
                  { h: "Count", v: (r) => r.v, num: true },
                  { h: "", v: (r) => <L to={r.to}>Part 2 →</L> },
                ]}
              />
            </Card>
          </>
        )}
      </Load>
    </>
  );
}
