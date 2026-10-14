import { money, num } from "../api.js";
import { Card, L, Load, PageHead, Table, useApi, useRunId } from "../ui.jsx";

const PAGE = 100;

export default function Transactions({ query }) {
  const runId = useRunId();
  const day = query.get("day") ?? "";
  const product = query.get("product") ?? "";
  const offset = Number(query.get("offset") ?? 0);
  const qs = new URLSearchParams({ ...(day && { day }), ...(product && { product }), limit: PAGE, offset });
  const state = useApi(`/runs/${runId}/transactions?${qs}`);

  const go = (next) => {
    const p = new URLSearchParams({ ...(day && { day }), ...(product && { product }), ...next });
    for (const [k, v] of [...p]) if (v === "" || v === "0") p.delete(k);
    window.location.hash = `#/run/${runId}/transactions?${p}`;
  };

  return (
    <>
      <PageHead title="Transactions">
        <form
          className="controls"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            go({ day: f.get("day"), product: f.get("product").trim().toUpperCase(), offset: "0" });
          }}
        >
          <label>
            Day <input name="day" type="number" min="1" max="60" defaultValue={day} style={{ width: 80 }} />
          </label>
          <label>
            Product ID <input name="product" defaultValue={product} placeholder="e.g. RTE-03" style={{ width: 110 }} />
          </label>
          <button type="submit">Filter</button>
          {(day || product) && (
            <button type="button" onClick={() => go({ day: "", product: "", offset: "0" })}>
              Clear
            </button>
          )}
        </form>
      </PageHead>
      <Load state={state}>
        {(d) => (
          <Card
            title={`${num(d.total)} transaction(s) · ${money(d.totalCents, 2)}`}
            sub={`${day ? `Day ${day}` : "All days"}${product ? ` · containing ${product}` : ""}. Showing ${d.total ? d.offset + 1 : 0}–${d.offset + d.transactions.length}.`}
          >
            <Table
              rows={d.transactions.map((t) => ({ ...t, key: t.txn_id }))}
              columns={[
                { h: "Txn", v: (t) => t.txn_id, num: true },
                { h: "Day", v: (t) => <L to={`day/${t.day}`}>Day {t.day}</L> },
                { h: "Time", v: (t) => `${String(t.hour).padStart(2, "0")}:00` },
                { h: "Mission", v: (t) => t.mission },
                {
                  h: "Lines",
                  v: (t) =>
                    t.lines.map((l) => (
                      <div key={l.line_no}>
                        {l.qty} × <L to={`product/${l.product_id}`}>{l.name}</L> @ {money(l.retail_cost, 2)} = {money(l.line_total_cents, 2)}
                      </div>
                    )),
                },
                { h: "Items", v: (t) => t.items, num: true },
                { h: "Total", v: (t) => money(t.total_cents, 2), num: true },
              ]}
            />
            <div className="controls">
              <button disabled={d.offset === 0} onClick={() => go({ offset: String(Math.max(0, d.offset - PAGE)) })}>
                ← Previous
              </button>
              <button disabled={d.offset + d.transactions.length >= d.total} onClick={() => go({ offset: String(d.offset + PAGE) })}>
                Next →
              </button>
            </div>
          </Card>
        )}
      </Load>
    </>
  );
}
