import { createContext, useContext, useEffect, useState } from "react";
import { api } from "./api.js";

export const RunContext = createContext(null);
export const useRunId = () => useContext(RunContext);

export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  useEffect(() => {
    if (!path) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path)
      .then((data) => live && setState({ data, error: null, loading: false }))
      .catch((error) => live && setState({ data: null, error, loading: false }));
    return () => {
      live = false;
    };
  }, [path]);
  return state;
}

export function Load({ state, children }) {
  if (state.error) return <div className="error">Could not load: {state.error.message}</div>;
  if (state.loading || !state.data) return <div className="loading">Loading…</div>;
  return children(state.data);
}

export function L({ to, children, className, title }) {
  const runId = useRunId();
  const href = to.startsWith("/") ? `#${to}` : `#/run/${runId}/${to}`;
  return (
    <a href={href} className={className} title={title}>
      {children}
    </a>
  );
}

export function PageHead({ title, question, children }) {
  return (
    <div className="page-head">
      <h1>{title}</h1>
      {question && <p className="question">Client question: {question}</p>}
      {children}
    </div>
  );
}

export function Card({ title, sub, children, className = "" }) {
  return (
    <section className={`card ${className}`}>
      {title && <h2>{title}</h2>}
      {sub && <p className="sub">{sub}</p>}
      {children}
    </section>
  );
}

export function Kpi({ label, value, sub, to }) {
  const body = (
    <>
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </>
  );
  return to ? (
    <L to={to} className="kpi">
      {body}
    </L>
  ) : (
    <div className="kpi">{body}</div>
  );
}

export const Note = ({ children }) => <p className="note">{children}</p>;

export function Table({ columns, rows, empty = "None recorded (0).", rowClass }) {
  if (!rows?.length) return <p className="muted small">{empty}</p>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.h} className={c.num ? "num" : undefined}>
                {c.h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key ?? r.id ?? i} className={rowClass?.(r)}>
              {columns.map((c) => (
                <td key={c.h} className={c.num ? "num" : undefined}>
                  {c.v(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Status({ status }) {
  const pass = status === "PASS";
  return (
    <span className={`badge ${pass ? "pass" : "fail"}`} aria-label={status}>
      {pass ? "✓" : "✕"} {status}
    </span>
  );
}

const SEVERITY = {
  info: { color: "var(--text-muted)", icon: "ⓘ" },
  warning: { color: "var(--warning)", icon: "▲" },
  critical: { color: "var(--critical)", icon: "●" },
};
export function Severity({ level }) {
  const s = SEVERITY[level] ?? SEVERITY.info;
  return (
    <span className="badge">
      <span style={{ color: s.color }} aria-hidden>
        {s.icon}
      </span>
      {level}
    </span>
  );
}

export const EVENT_INFO = {
  EXPIRED_REMOVED: "Expired lots removed from sale at opening and written off at cost",
  SOLD_OUT: "Stock hit zero during the day; unmet demand recorded as lost",
  LOW_STOCK: "Usable stock unusually thin for this product type",
  NEAR_EXPIRY: "Units that will expire at the next opening (excluded from usable stock)",
  SLOW_MOVER: "Stock high vs observed sales, or high perishable write-off",
  SLOW_MOVER_CLEARED: "Slow-mover flag lifted; normal ordering restored",
  ADJUST_SAFETY: "Per-product safety factor raised after a sell-out or cut after write-off",
  REORDER: "Replenishment order placed (paid now, arrives next morning)",
  CASH_CONSTRAINED: "Order cut back because cash was insufficient",
  LOW_CASH: "Cash after orders below the warning threshold",
  FINAL_DAY_NO_ORDER: "Last simulated day: no orders (nothing could arrive)",
};
