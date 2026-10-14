import { L, Load, PageHead, useApi, useRunId } from "../ui.jsx";

const STEPS = [
  ["observation", "Observation"],
  ["evidence", "Evidence"],
  ["diagnosis", "Diagnosis"],
  ["implication", "Business implication"],
  ["recommendation", "Recommendation"],
];

export default function Findings() {
  const runId = useRunId();
  const state = useApi(`/runs/${runId}/findings`);
  return (
    <>
      <PageHead title="Part 3 · Commercial diagnosis and management recommendations" question="What should the client consider next?">
        <p className="muted small">
          Three material findings from Parts 1 and 2. Every figure is computed from this run's stored history; each evidence item links to the record behind it.
        </p>
      </PageHead>
      <Load state={state}>
        {(d) =>
          d.findings.map((f) => (
            <section key={f.id} className={`card finding ${f.kind}`}>
              <p className="small muted" style={{ margin: 0 }}>
                Finding {f.id} · <b>{f.kind}</b>
              </p>
              <h2>{f.title}</h2>
              <dl className="chain">
                {STEPS.map(([key, label]) => (
                  <div key={key} style={{ display: "contents" }}>
                    <dt>{label}</dt>
                    <dd>
                      {key === "evidence" ? (
                        <ul className="evidence">
                          {f.evidence.map((e) => (
                            <li key={e.label}>
                              {e.label}: <b>{e.value}</b> <L to={e.link}>→ view</L>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        f[key]
                      )}
                    </dd>
                  </div>
                ))}
                <dt>Model limitation</dt>
                <dd className="limitation">{f.limitation}</dd>
              </dl>
            </section>
          ))
        }
      </Load>
    </>
  );
}
