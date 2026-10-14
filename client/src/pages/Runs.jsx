import { useState } from "react";
import { api, money, num } from "../api.js";
import { Card, Load, PageHead, Table } from "../ui.jsx";

export default function Runs({ runs, onCreated }) {
  const [seed, setSeed] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function start() {
    setBusy(true);
    setResult(null);
    const started = performance.now();
    try {
      const body = seed === "" ? {} : { seed: Number(seed) };
      const r = await api("/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      setResult({ ok: true, ...r, wallMs: Math.round(performance.now() - started) });
      onCreated();
    } catch (e) {
      setResult({ ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHead title="Simulation runs">
        <p className="muted">
          A run is one complete 60-day operating history. Its configuration is frozen when it starts and its history cannot be edited.
          The <b>Submitted Run</b> is the one assessed; any run started here is a separate verification run and does not change it.
        </p>
      </PageHead>

      <Card title="Start a new verification run" sub="Runs the full 60 days with the current model and stores it as a new run. Takes about 1–2 seconds.">
        <div className="controls">
          <label>
            Seed (optional){" "}
            <input type="number" min="0" max="2147483647" value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="random" style={{ width: 130 }} />
          </label>
          <button className="primary" onClick={start} disabled={busy}>
            {busy ? "Running 60 days…" : "Start new run"}
          </button>
        </div>
        {result?.ok && (
          <p>
            Completed <a href={`#/run/${result.runId}`} className="mono">{result.runId}</a> (seed {result.seed}) in {num(result.durationMs)} ms.{" "}
            <a href={`#/run/${result.runId}/assurance`}>Check its assurance →</a>
          </p>
        )}
        {result && !result.ok && <div className="error">{result.error}</div>}
      </Card>

      <Card title="All runs">
        <Load state={runs}>
          {(d) => (
            <Table
              rows={d.runs.map((r) => ({ ...r, key: r.run_id }))}
              empty="No runs yet. Start one above."
              rowClass={(r) => (r.submitted ? "hl" : undefined)}
              columns={[
                { h: "Run ID", v: (r) => <a className="mono" href={`#/run/${r.run_id}`}>{r.run_id}</a> },
                { h: "Role", v: (r) => (r.submitted ? <span className="badge submitted">★ Submitted</span> : <span className="muted">verification</span>) },
                { h: "Created", v: (r) => new Date(r.created_at).toLocaleString("en-AU") },
                { h: "Status", v: (r) => `${r.status} · ${r.days}/60 days` },
                { h: "Seed", v: (r) => r.seed, num: true },
                { h: "Model", v: (r) => r.model_version },
                { h: "Run time", v: (r) => `${num(r.duration_ms)} ms`, num: true },
                { h: "Revenue", v: (r) => money(r.revenue_cents), num: true },
                { h: "Closing cash", v: (r) => money(r.closing_cash_cents), num: true },
              ]}
            />
          )}
        </Load>
      </Card>
    </>
  );
}
