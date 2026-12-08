#!/usr/bin/env node
'use strict';
// Spawns the real server in a separate process (rate limits off, quiet logs) and measures throughput/latency.
//   npm run loadtest      (CONNECTIONS=32 DURATION=4 to tune)
const { spawn } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const PORT = 4399, BASE = `http://127.0.0.1:${PORT}`;
const CONNECTIONS = Number(process.env.CONNECTIONS) || 32, DURATION = (Number(process.env.DURATION) || 4) * 1000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const q = (arr, p) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0;

const TARGETS = [
  { name: 'GET  /api/health', req: () => fetch(`${BASE}/api/health`) },
  { name: 'GET  /api/worlds (JSON list)', req: () => fetch(`${BASE}/api/worlds`) },
  { name: 'POST /api/labs/chemistry/balance', req: () => fetch(`${BASE}/api/labs/chemistry/balance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"equation":"KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2"}' }) },
  { name: 'POST /api/labs/orbit (RK4 simulation)', req: () => fetch(`${BASE}/api/labs/orbit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"speedRatio":0.85}' }) },
];

async function bench(t) {
  const lat = []; let errors = 0; const end = Date.now() + DURATION;
  await Promise.all(Array.from({ length: CONNECTIONS }, async () => {
    while (Date.now() < end) { const s = process.hrtime.bigint(); try { const r = await t.req(); await r.arrayBuffer(); if (r.status >= 500) errors++; } catch { errors++; } lat.push(Number(process.hrtime.bigint() - s) / 1e6); }
  }));
  lat.sort((a, b) => a - b);
  return { name: t.name, 'req/s': Math.round(lat.length / (DURATION / 1000)), 'p50 ms': +q(lat, 0.5).toFixed(1), 'p95 ms': +q(lat, 0.95).toFixed(1), 'p99 ms': +q(lat, 0.99).toFixed(1), errors };
}

(async () => {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'src', 'server.js')], { env: { ...process.env, PORT: String(PORT), DB_FILE: ':memory:', RATE_LIMIT_DISABLED: '1', LOG_LEVEL: 'silent', NODE_ENV: 'development', TEACHER_PASSWORD: crypto.randomBytes(12).toString('base64url') }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { await sleep(100); } }
    console.log(`connections=${CONNECTIONS} duration=${DURATION / 1000}s/endpoint node=${process.version} cpus=${require('os').cpus().length}`);
    const rows = []; for (const t of TARGETS) rows.push(await bench(t));
    console.table(rows);
  } finally { child.kill('SIGTERM'); }
})();
