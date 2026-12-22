/** Small in-process metrics, exposed in Prometheus text format. */
const buckets = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const hist = new Array(buckets.length + 1).fill(0);
const byStatus = new Map<string, number>();
const jobs = new Map<string, number>();
let sumMs = 0, count = 0, errors = 0;
export const metrics = {
  request(method: string, status: number, ms: number) { const k = `${method}:${Math.floor(status / 100)}xx`; byStatus.set(k, (byStatus.get(k) ?? 0) + 1); const i = buckets.findIndex((b) => ms <= b); hist[i < 0 ? buckets.length : i]++; sumMs += ms; count++; },
  error() { errors++; },
  job(name: string, outcome: 'ok' | 'failed') { const k = `${name}:${outcome}`; jobs.set(k, (jobs.get(k) ?? 0) + 1); },
  render(gauges: Record<string, number>) {
    const out = ['# TYPE http_request_duration_ms histogram']; let acc = 0;
    buckets.forEach((b, i) => { acc += hist[i]; out.push(`http_request_duration_ms_bucket{le="${b}"} ${acc}`); });
    out.push(`http_request_duration_ms_bucket{le="+Inf"} ${count}`, `http_request_duration_ms_sum ${sumMs.toFixed(1)}`, `http_request_duration_ms_count ${count}`, `unhandled_errors_total ${errors}`);
    for (const [k, v] of byStatus) { const [m, s] = k.split(':'); out.push(`http_requests_total{method="${m}",status="${s}"} ${v}`); }
    for (const [k, v] of jobs) { const [n, o] = k.split(':'); out.push(`jobs_total{job="${n}",outcome="${o}"} ${v}`); }
    for (const k in gauges) out.push(`${k} ${gauges[k]}`);
    return out.join('\n') + '\n';
  },
};
