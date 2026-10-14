import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb, getSubmittedRunId } from "./db.js";
import routes from "./routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 3000);
const db = openDb();

app.use(express.json());

app.get("/api/health", (req, res) =>
	res.json({ status: "ok", submittedRunId: getSubmittedRunId(db) }),
);
app.use("/api", routes(db));

app.use(express.static(path.join(here, "../client/dist")));

app.use((err, req, res, next) => {
	console.error(err);
	res.status(err.status ?? 500).json({ error: err.message });
});

app.listen(port, () =>
	console.log(`Autonomous Supermarket running at http://localhost:${port}`),
);
