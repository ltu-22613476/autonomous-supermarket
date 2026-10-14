export async function api(path, options) {
  const res = await fetch(`/api${path}`, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}

export const money = (cents, dp = 0) =>
  cents == null
    ? "—"
    : (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD", minimumFractionDigits: dp, maximumFractionDigits: dp });
export const num = (n, dp = 0) =>
  n == null ? "—" : Number(n).toLocaleString("en-AU", { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const pct = (n, dp = 1) => (n == null ? "—" : `${Number(n).toFixed(dp)}%`);
export const hour = (h) => (h == null ? "—" : `${String(h).padStart(2, "0")}:00`);
export const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
