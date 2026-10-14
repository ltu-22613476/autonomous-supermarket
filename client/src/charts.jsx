import { useLayoutEffect, useRef, useState } from "react";

const SERIES = ["var(--series-1)", "var(--series-2)"];
const PAD = { top: 10, right: 12, bottom: 24, left: 52 };
const END_LABEL_W = 90;

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function niceScale(max) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] };
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const top = step * Math.ceil(max / step);
  return { max: top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}

function Legend({ items, square }) {
  if (items.length < 2) return null;
  return (
    <div className="legend">
      {items.map((it, i) => (
        <span key={it.label}>
          <span className={`key${square ? " sq" : ""}`} style={{ background: SERIES[it.slot ?? i] }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

function YAxis({ scale, y, width, format }) {
  return (
    <g className="axis">
      {scale.ticks.map((t) => (
        <g key={t}>
          <line className="gridline" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
          <text x={PAD.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
            {format(t)}
          </text>
        </g>
      ))}
    </g>
  );
}

function Tooltip({ hover, width, children }) {
  if (!hover) return null;
  const left = Math.min(Math.max(hover.x + 10, 0), width - 170);
  return (
    <div className="tooltip" style={{ left, top: 0 }}>
      {children}
    </div>
  );
}

export function ColumnChart({ data, height = 200, yFormat = String, xFormat = String, xEvery = 1, legend = [], tip, onPick, label }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  if (!width) return <div className="chart" ref={ref} style={{ height }} />;
  const scale = niceScale(Math.max(...data.map((d) => d.y)));
  const plotW = width - PAD.left - PAD.right;
  const band = plotW / data.length;
  const barW = Math.min(24, Math.max(2, band - 2));
  const y = (v) => PAD.top + (1 - v / scale.max) * (height - PAD.top - PAD.bottom);
  const base = y(0);
  return (
    <div className="chart" ref={ref}>
      <Legend items={legend} square />
      <svg width={width} height={height} role="img" aria-label={label}>
        <YAxis scale={scale} y={y} width={width} format={yFormat} />
        {data.map((d, i) => {
          const x = PAD.left + i * band + (band - barW) / 2;
          const top = y(d.y);
          const h = Math.max(0, base - top);
          const r = Math.min(4, h, barW / 2);
          return (
            <g key={i}>
              <path
                d={`M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z`}
                fill={SERIES[d.slot ?? 0]}
                opacity={hover && hover.i !== i ? 0.55 : 1}
              />
              <rect
                x={PAD.left + i * band}
                y={PAD.top}
                width={band}
                height={base - PAD.top}
                fill="transparent"
                style={{ cursor: onPick ? "pointer" : "default" }}
                onMouseEnter={() => setHover({ i, x: PAD.left + i * band })}
                onMouseLeave={() => setHover(null)}
                onClick={() => onPick?.(d)}
              />
            </g>
          );
        })}
        <line className="baseline" x1={PAD.left} x2={width - PAD.right} y1={base} y2={base} />
        <g className="axis">
          {data.map((d, i) =>
            i % xEvery === 0 ? (
              <text key={i} x={PAD.left + i * band + band / 2} y={height - 8} textAnchor="middle">
                {xFormat(d.x)}
              </text>
            ) : null,
          )}
        </g>
      </svg>
      <Tooltip hover={hover} width={width}>
        {hover && tip(data[hover.i]).map((line, k) => (k === 0 ? <b key={k}>{line}</b> : <div key={k}>{line}</div>))}
      </Tooltip>
    </div>
  );
}

export function LineChart({ xs, series, height = 210, yFormat = String, xFormat = String, xEvery = 1, label, onPick }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  if (!width) return <div className="chart" ref={ref} style={{ height }} />;
  const scale = niceScale(Math.max(...series.flatMap((s) => s.values)));
  const plotW = width - PAD.left - PAD.right - (series.length > 1 ? END_LABEL_W : 0);
  const x = (i) => PAD.left + (xs.length === 1 ? 0 : (i * plotW) / (xs.length - 1));
  const y = (v) => PAD.top + (1 - v / scale.max) * (height - PAD.top - PAD.bottom);
  const move = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - PAD.left) / plotW) * (xs.length - 1));
    if (i >= 0 && i < xs.length) setHover({ i, x: x(i) });
  };
  return (
    <div className="chart" ref={ref}>
      <Legend items={series.map((s, i) => ({ label: s.label, slot: i }))} />
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={label}
        onMouseMove={move}
        onMouseLeave={() => setHover(null)}
        onClick={() => hover && onPick?.(hover.i)}
        style={{ cursor: onPick ? "pointer" : "default" }}
      >
        <YAxis scale={scale} y={y} width={width - (series.length > 1 ? END_LABEL_W : 0)} format={yFormat} />
        <line className="baseline" x1={PAD.left} x2={PAD.left + plotW} y1={y(0)} y2={y(0)} />
        {series.map((s, si) => (
          <g key={s.label}>
            <path d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")} fill="none" stroke={SERIES[si]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            {series.length > 1 && (
              <text className="endlabel" x={x(xs.length - 1) + 8} y={y(s.values.at(-1))} dy="0.32em">
                {s.label}
              </text>
            )}
          </g>
        ))}
        {hover && (
          <g>
            <line x1={hover.x} x2={hover.x} y1={PAD.top} y2={y(0)} stroke="var(--border)" />
            {series.map((s, si) => (
              <circle key={si} cx={hover.x} cy={y(s.values[hover.i])} r="4" fill={SERIES[si]} stroke="var(--surface-1)" strokeWidth="2" />
            ))}
          </g>
        )}
        <g className="axis">
          {xs.map((v, i) =>
            i % xEvery === 0 ? (
              <text key={i} x={x(i)} y={height - 8} textAnchor="middle">
                {xFormat(v)}
              </text>
            ) : null,
          )}
        </g>
      </svg>
      <Tooltip hover={hover} width={width}>
        {hover && (
          <>
            <b>{xFormat(xs[hover.i])}</b>
            {series.map((s, si) => (
              <div key={si}>
                {series.length > 1 && <span className="legend"><span className="key" style={{ background: SERIES[si] }} /></span>}
                {s.label}: {yFormat(s.values[hover.i])}
              </div>
            ))}
          </>
        )}
      </Tooltip>
    </div>
  );
}

export function HBars({ rows, link }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div key={r.label} style={{ display: "contents" }}>
          <div className="lbl" title={r.label}>
            {r.to && link ? link(r) : r.label}
          </div>
          <div className="track" title={`${r.label}: ${r.display}`}>
            <div className="bar" style={{ width: `calc((100% - 70px) * ${r.value / max})` }} />
            <span className="val">{r.display}</span>
          </div>
        </div>
      ))}
    </div>
  );
}
