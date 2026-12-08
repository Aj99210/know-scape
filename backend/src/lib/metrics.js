'use strict';
// Prometheus text-format metrics without any dependency.
const BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const requests = new Map();   // "method|route|class" -> count
const latency = new Map();    // "route" -> {buckets[], sum, count}
const gauges = new Map();     // name -> () => number

function observe(method, route, status, ms) {
  const k = `${method}|${route}|${Math.floor(status / 100)}xx`;
  requests.set(k, (requests.get(k) || 0) + 1);
  let h = latency.get(route);
  if (!h) { h = { buckets: new Array(BUCKETS.length).fill(0), sum: 0, count: 0 }; latency.set(route, h); }
  h.sum += ms; h.count += 1;
  for (let i = 0; i < BUCKETS.length; i++) if (ms <= BUCKETS[i]) h.buckets[i] += 1;
}
const gauge = (name, fn) => gauges.set(name, fn);

function render() {
  const out = ['# TYPE knowscape_http_requests_total counter'];
  for (const [k, v] of requests) {
    const [m, r, c] = k.split('|');
    out.push(`knowscape_http_requests_total{method="${m}",route="${r}",status="${c}"} ${v}`);
  }
  out.push('# TYPE knowscape_http_request_duration_ms histogram');
  for (const [route, h] of latency) {
    BUCKETS.forEach((b, i) => out.push(`knowscape_http_request_duration_ms_bucket{route="${route}",le="${b}"} ${h.buckets[i]}`));
    out.push(`knowscape_http_request_duration_ms_bucket{route="${route}",le="+Inf"} ${h.count}`);
    out.push(`knowscape_http_request_duration_ms_sum{route="${route}"} ${h.sum.toFixed(2)}`);
    out.push(`knowscape_http_request_duration_ms_count{route="${route}"} ${h.count}`);
  }
  for (const [name, fn] of gauges) { out.push(`# TYPE ${name} gauge`, `${name} ${fn()}`); }
  const mem = process.memoryUsage();
  out.push('# TYPE process_resident_memory_bytes gauge', `process_resident_memory_bytes ${mem.rss}`,
    '# TYPE process_uptime_seconds gauge', `process_uptime_seconds ${Math.round(process.uptime())}`);
  return out.join('\n') + '\n';
}

module.exports = { observe, gauge, render };
