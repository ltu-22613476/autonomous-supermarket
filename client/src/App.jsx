import { useEffect, useState } from "react";
import { RunContext, useApi } from "./ui.jsx";
import Runs from "./pages/Runs.jsx";
import Overview from "./pages/Overview.jsx";
import Declaration from "./pages/Declaration.jsx";
import Business from "./pages/Business.jsx";
import Operations from "./pages/Operations.jsx";
import Findings from "./pages/Findings.jsx";
import Assurance from "./pages/Assurance.jsx";
import Daily from "./pages/Daily.jsx";
import Product from "./pages/Product.jsx";
import Transactions from "./pages/Transactions.jsx";

function useHash() {
  const [hash, setHash] = useState(() => window.location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash.slice(1) || "/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [path, query = ""] = hash.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(query) };
}

const TABS = [
  ["", "Overview"],
  ["declaration", "Model Declaration"],
  ["report", "1 · Business"],
  ["operations", "2 · Operations"],
  ["findings", "3 · Findings"],
  ["assurance", "4 · Assurance"],
  ["day/1", "Daily Reports"],
];

export default function App() {
  const { parts, query } = useHash();
  const [runsVersion, setRunsVersion] = useState(0);
  const runs = useApi(`/runs?v=${runsVersion}`);

  useEffect(() => {
    if (parts.length || !runs.data) return;
    const target = runs.data.submittedRunId ?? runs.data.runs[0]?.run_id;
    window.location.replace(target ? `#/run/${encodeURIComponent(target)}` : "#/runs");
  }, [parts.length, runs.data]);

  const runId = parts[0] === "run" ? parts[1] : null;
  const section = parts[0] === "run" ? parts[2] ?? "" : parts[0];
  const run = runs.data?.runs.find((r) => r.run_id === runId);

  let page = <div className="loading">Loading…</div>;
  if (parts[0] === "runs") page = <Runs runs={runs} onCreated={() => setRunsVersion((v) => v + 1)} />;
  else if (runId) {
    const arg = parts[3];
    page = {
      "": <Overview />,
      declaration: <Declaration />,
      report: <Business />,
      operations: <Operations />,
      findings: <Findings />,
      assurance: <Assurance />,
      day: <Daily day={Number(arg) || 1} lastDay={run?.days || 60} />,
      product: <Product productId={arg} />,
      transactions: <Transactions query={query} />,
    }[section] ?? <p>Unknown page.</p>;
  }

  return (
    <RunContext.Provider value={runId}>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <h1>Autonomous Supermarket</h1>
            <span className="where">Swanston St / Melbourne Town Hall · 60-day simulation · remote manager view</span>
          </div>
          {runId && (
            <div className="runbar">
              <span>
                Run <b className="mono">{runId}</b>
              </span>
              {run?.submitted ? (
                <span className="badge submitted">★ Submitted Run</span>
              ) : (
                run && <span className="badge">Verification run (not the Submitted Run)</span>
              )}
              {run && <span>{run.days}/60 days · {run.status}</span>}
              <a href="#/runs">All runs</a>
            </div>
          )}
          <nav className="tabs">
            {runId &&
              TABS.map(([to, label]) => (
                <a
                  key={label}
                  href={`#/run/${encodeURIComponent(runId)}${to ? "/" + to : ""}`}
                  className={(to.split("/")[0] || "") === section ? "active" : undefined}
                >
                  {label}
                </a>
              ))}
            <a href="#/runs" className={section === "runs" ? "active" : undefined}>
              Runs
            </a>
          </nav>
        </div>
      </header>
      <main key={`${runId}/${section}`}>{page}</main>
    </RunContext.Provider>
  );
}

