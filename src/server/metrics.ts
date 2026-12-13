// Small in-process Prometheus registry. Labels are low-cardinality enums, never user data.
const counters = new Map<string, number>();
const hist = new Map<string, { buckets: number[]; counts: number[]; sum: number; n: number }>();
const key = (name: string, labels?: Record<string, string>) =>
  labels && Object.keys(labels).length
    ? `${name}{${Object.entries(labels).sort().map(([k, v]) => `${k}="${v.replace(/[^a-zA-Z0-9_.:-]/g, "_")}"`).join(",")}}`
    : name;

export function inc(name: string, labels?: Record<string, string>, by = 1) {
  const k = key(name, labels);
  counters.set(k, (counters.get(k) ?? 0) + by);
}
export function observe(name: string, value: number, buckets: number[]) {
  if (!Number.isFinite(value)) return;
  let h = hist.get(name);
  if (!h) { h = { buckets, counts: buckets.map(() => 0), sum: 0, n: 0 }; hist.set(name, h); }
  buckets.forEach((b, i) => { if (value <= b) h.counts[i] = (h.counts[i] ?? 0) + 1; });
  h.sum += value; h.n += 1;
}
export const BUCKETS = {
  ms: [100, 250, 500, 1000, 2000, 4000, 8000, 16000],
  rtt: [25, 50, 100, 200, 400, 800, 1600],
  pct: [0.5, 1, 2, 5, 10, 20, 40],
  jitter: [5, 10, 20, 40, 80, 160],
};

export function render(gauges: Record<string, number> = {}): string {
  const out: string[] = [];
  for (const [k, v] of [...counters].sort()) out.push(`${k} ${v}`);
  for (const [name, h] of hist) {
    h.buckets.forEach((b, i) => out.push(`${name}_bucket{le="${b}"} ${h.counts[i]}`));
    out.push(`${name}_bucket{le="+Inf"} ${h.n}`, `${name}_sum ${h.sum}`, `${name}_count ${h.n}`);
  }
  for (const [k, v] of Object.entries(gauges)) out.push(`${k} ${v}`);
  return out.join("\n") + "\n";
}
