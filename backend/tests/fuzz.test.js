'use strict';
process.env.RATE_LIMIT_DISABLED = '1';       // fuzz hammers every route; limiter behaviour is covered elsewhere
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, png } = require('./helpers');
const registry = require('../src/lib/registry');

let t, teacher, cls, student;
before(async () => {
  t = await start(); teacher = await t.login();
  cls = (await t.call('POST', '/api/classes', { token: teacher, body: { name: 'Fuzz room' } })).body;
  student = (await t.call('POST', '/api/classes/join', { body: { code: cls.joinCode, name: 'Fuzzy' } })).body;
});
after(async () => { await t.close(); });

const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const pickOf = (r, a) => a[Math.floor(r() * a.length)];
const STR = ['', ' ', 'A'.repeat(3000), '<img src=x onerror=1>', "' OR '1'='1", '../../etc/passwd', '😀'.repeat(30), '\u0000\u0001', '__proto__', 'constructor', 'NaN', '-1', '1e999', 'null', 'true', '[]', '{}', 'Orbital speed', 'Change', 'same', 'gravity-drop', 'HCl + NaOH -> NaCl + H2O'];
function junk(r, depth = 0) {
  const k = r();
  if (k < 0.12) return null; if (k < 0.2) return r() < 0.5; if (k < 0.35) return pickOf(r, [0, -0, 1, -1, 1.5, 2 ** 53, 1e308, -1e308, 1e-320, 42, 999999999]);
  if (k < 0.6 || depth > 3) return pickOf(r, STR);
  if (k < 0.78) return Array.from({ length: Math.floor(r() * 5) }, () => junk(r, depth + 1));
  const o = {}; for (let i = Math.floor(r() * 5); i > 0; i--) o[pickOf(r, ['type', 'concept', 'step', 'payload', 'name', 'code', 'text', 'answer', 'worldId', 'equation', 'acid', 'base', 'speed', 'n', '__proto__', 'constructor', 'x'])] = junk(r, depth + 1); return o;
}

test(`fuzz: ${'every'} registered route survives hostile input without a 5xx and always returns structured errors`, async () => {
  const r = rng(1337); let sent = 0; const seen = new Map();
  const logoutPath = '/api/auth/logout';
  for (const route of registry.routes) {
    for (let i = 0; i < 25; i++) {
      let path = route.path.replace(':classId', () => (route.method === 'delete' && route.path === '/api/classes/:classId' ? 'x' + i : r() < 0.7 ? cls.id : pickOf(r, ['PHY-11B', 'nope', '__proto__'])))
        .replace(':studentId', () => pickOf(r, [student.student.id, 'me', 'zzz'])).replace(/:[A-Za-z]+/g, () => pickOf(r, ['gravity-drop', 'fig_x', 'abc123', '%00', 'a'.repeat(100)]));
      const qs = r() < 0.5 ? '?' + Array.from({ length: Math.floor(r() * 4) }, () => `${encodeURIComponent(pickOf(r, ['limit', 'offset', 'q', 'concept', 'step', 'minutes', 'worldId', 'ticket', 'caption', 'before', 'x', '__proto__']))}=${encodeURIComponent(String(pickOf(r, STR)))}`).join('&') : '';
      const headers = {};
      const who = route.path === logoutPath ? 'garbage' : pickOf(r, ['none', 'teacher', 'teacher', 'student', 'student', 'garbage']);
      if (who === 'teacher') headers.authorization = `Bearer ${teacher}`; else if (who === 'student') headers.authorization = `Bearer ${student.token}`; else if (who === 'garbage') headers.authorization = pickOf(r, ['Bearer x', 'Bearer ' + 'a'.repeat(3000), 'Basic zzz', 'Bearer a.b.c', '']);
      if (r() < 0.2) headers['idempotency-key'] = pickOf(r, ['short', 'k'.repeat(200), 'validkey-12345', 'bad key with spaces!']);
      if (r() < 0.1) headers['content-type'] = pickOf(r, ['text/plain', 'application/xml', 'image/png', 'multipart/form-data; boundary=x', '']);
      let body;
      if (route.method !== 'get') {
        const k = r();
        if (route.raw && k < 0.6) { body = Buffer.concat([png(800, 600), Buffer.from(String(Math.random()))]); headers['content-type'] = pickOf(r, ['image/png', 'image/jpeg', 'image/webp']); }
        else if (k < 0.15) { body = pickOf(r, ['{bad', '', '[', 'null', '"s"', '123', '{"a":' + '['.repeat(500)]); headers['content-type'] = headers['content-type'] || 'application/json'; }
        else { body = JSON.stringify(junk(r)); headers['content-type'] = headers['content-type'] || 'application/json'; }
      }
      const res = await fetch(t.base + path + qs, { method: route.method.toUpperCase(), headers, body }).catch(e => { throw new Error(`${route.method} ${path}: ${e.message}`); });
      const txt = await res.text(); sent++;
      seen.set(res.status, (seen.get(res.status) || 0) + 1);
      assert.ok(res.status < 500, `${route.method.toUpperCase()} ${path}${qs} -> ${res.status}\nhdr=${JSON.stringify(headers).slice(0, 200)}\nbody=${String(body).slice(0, 200)}\n${txt.slice(0, 300)}`);
      if (res.status >= 400) { const j = JSON.parse(txt); assert.ok(j.error && j.error.code && j.error.requestId, `unstructured error from ${route.method} ${path}: ${txt.slice(0, 200)}`); }
    }
  }
  assert.ok(sent >= registry.routes.length * 25);
  assert.ok(seen.has(200) || seen.has(201), 'fuzz never produced a success, inputs may be too hostile');
  console.log(`# fuzz: ${sent} hostile requests across ${registry.routes.length} routes; status histogram ${JSON.stringify(Object.fromEntries([...seen].sort()))}`);
});

test('server is still healthy after the fuzz run', async () => {
  assert.equal((await t.call('GET', '/api/health')).status, 200);
  assert.equal((await t.call('GET', '/api/ready')).status, 200);
});
