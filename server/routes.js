import { Router } from "express";
import { runSimulation } from "./sim/simulate.js";
import { getSubmittedRunId } from "./db.js";
import { businessReport, operationsReport } from "./reports/report.js";
import { dailyReport, productLedger, transactionList } from "./reports/daily.js";
import { declaration } from "./reports/declaration.js";
import { findings } from "./reports/findings.js";
import { assurance } from "./reports/assurance.js";

const notFound = (res, what) => res.status(404).json({ error: `${what} not found` });
const intParam = (v) => (v === undefined || v === "" ? undefined : /^\d+$/.test(v) ? Number(v) : NaN);

export default function routes(db) {
  const api = Router();

  api.get("/runs", (req, res) => {
    const submitted = getSubmittedRunId(db);
    const runs = db
      .prepare(
        `SELECT r.run_id, r.created_at, r.status, r.seed, r.model_version, r.duration_ms,
           count(d.day) AS days, sum(d.revenue_cents) AS revenue_cents,
           max(CASE WHEN d.day = r.days THEN d.closing_cash_cents END) AS closing_cash_cents
         FROM runs r LEFT JOIN days d USING (run_id)
         GROUP BY r.run_id ORDER BY r.created_at DESC`,
      )
      .all();
    res.json({ submittedRunId: submitted, runs: runs.map((r) => ({ ...r, submitted: r.run_id === submitted })) });
  });

  api.post("/runs", (req, res) => {
    const seed = req.body?.seed;
    if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31)) {
      return res.status(400).json({ error: "seed must be an integer from 0 to 2147483647" });
    }
    res.status(201).json(runSimulation(db, { seed }));
  });

  api.get("/runs/submitted", (req, res) => res.json({ runId: getSubmittedRunId(db) }));

  api.use("/runs/:id", (req, res, next) => {
    const run = db.prepare("SELECT run_id, days FROM runs WHERE run_id = ?").get(req.params.id);
    if (!run) return notFound(res, "Run");
    req.run = run;
    next();
  });

  api.get("/runs/:id/declaration", (req, res) => res.json(declaration(db, req.run.run_id)));
  api.get("/runs/:id/report", (req, res) =>
    res.json({ business: businessReport(db, req.run.run_id), operations: operationsReport(db, req.run.run_id) }),
  );
  api.get("/runs/:id/findings", (req, res) => res.json(findings(db, req.run.run_id)));
  api.get("/runs/:id/assurance", (req, res) => res.json(assurance(db, req.run.run_id)));

  api.get("/runs/:id/days/:day", (req, res) => {
    const day = intParam(req.params.day);
    if (!(day >= 1 && day <= req.run.days)) return notFound(res, `Day ${req.params.day}`);
    res.json(dailyReport(db, req.run.run_id, day));
  });

  api.get("/runs/:id/products/:pid", (req, res) => {
    const ledger = productLedger(db, req.run.run_id, req.params.pid);
    return ledger ? res.json(ledger) : notFound(res, `Product ${req.params.pid}`);
  });

  api.get("/runs/:id/transactions", (req, res) => {
    const day = intParam(req.query.day);
    const limit = intParam(req.query.limit);
    const offset = intParam(req.query.offset);
    if ([day, limit, offset].some(Number.isNaN)) return res.status(400).json({ error: "day, limit and offset must be whole numbers" });
    res.json(transactionList(db, req.run.run_id, { day, product: req.query.product || undefined, limit, offset }));
  });

  return api;
}
