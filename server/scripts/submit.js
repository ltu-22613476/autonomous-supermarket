import { openDb, getSubmittedRunId } from "../db.js";
import { assurance } from "../reports/assurance.js";

const runId = process.argv[2];
const db = openDb();
if (!runId) {
  console.error(`Usage: npm run submit -- <RUN-ID>\nCurrent Submitted Run: ${getSubmittedRunId(db) ?? "none"}`);
  process.exit(1);
}
const run = db.prepare("SELECT status FROM runs WHERE run_id = ?").get(runId);
if (!run) {
  console.error(`No run ${runId}.`);
  process.exit(1);
}
if (run.status !== "completed") {
  console.error(`${runId} is ${run.status}, not completed.`);
  process.exit(1);
}
const a = assurance(db, runId);
if (a.overall !== "PASS") {
  console.error(`${runId} fails assurance (${a.summary}): ${a.exceptions.map((e) => `#${e.id} ${e.name}`).join("; ")}`);
  process.exit(1);
}
db.prepare("INSERT INTO meta (key, value) VALUES ('submitted_run_id', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(runId);
console.log(`Submitted Run is now ${runId} (${a.summary}).`);
