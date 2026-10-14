import { openDb } from "../db.js";
import { runSimulation } from "../sim/simulate.js";
import { assurance } from "../reports/assurance.js";

const i = process.argv.indexOf("--seed");
const seed = i > 0 ? Number(process.argv[i + 1]) : undefined;
if (seed !== undefined && !(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31)) {
  console.error("--seed must be an integer from 0 to 2147483647");
  process.exit(1);
}
const db = openDb();
const { runId, seed: used, durationMs } = runSimulation(db, { seed });
const a = assurance(db, runId);
console.log(`${runId}  seed ${used}  ${durationMs} ms  assurance ${a.overall} (${a.summary})`);
