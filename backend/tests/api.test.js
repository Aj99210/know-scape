'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, png, PW } = require('./helpers');

let t, teacher;
before(async () => { t = await start(); teacher = await t.login(); });
after(async () => { await t.close(); });

test('meta: health, ready, docs, openapi, metrics', async () => {
  assert.equal((await t.call('GET', '/api/health')).body.status, 'ok');
  assert.equal((await t.call('GET', '/api/ready')).body.status, 'ready');
  const spec = (await t.call('GET', '/api/openapi.json')).body;
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(Object.keys(spec.paths).length > 30);
  assert.ok(spec.paths['/api/classes/{classId}/pulse'].get['x-auth'] === 'teacher');
  assert.match((await t.call('GET', '/api/docs')).text, /KNOWSCAPE API/);
  assert.match((await t.call('GET', '/api/metrics')).text, /knowscape_http_requests_total/);
});

test('every registered route is documented (no drift)', async () => {
  const registry = require('../src/lib/registry');
  const spec = (await t.call('GET', '/api/openapi.json')).body;
  for (const r of registry.routes) assert.ok(spec.paths[r.path.replace(/:([A-Za-z]+)/g, '{$1}')][r.method], `${r.method} ${r.path} missing`);
});

test('errors: 404, 405 with Allow, invalid JSON, wrong content type, huge body, request id', async () => {
  const nf = await t.call('GET', '/api/nope'); assert.equal(nf.status, 404); assert.equal(nf.body.error.code, 'NOT_FOUND'); assert.ok(nf.body.error.requestId);
  const mna = await t.call('DELETE', '/api/health'); assert.equal(mna.status, 405); assert.match(mna.headers.get('allow'), /GET/);
  assert.equal((await t.call('POST', '/api/auth/login', { body: '{bad json', headers: { 'content-type': 'application/json' } })).body.error.code, 'INVALID_JSON');
  assert.equal((await t.call('POST', '/api/auth/login', { raw: 'email=a', headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await t.call('POST', '/api/auth/login', { body: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(40000) }) })).status, 413);
  const rid = await t.call('GET', '/api/health', { headers: { 'x-request-id': 'my-trace-id-12345' } }); assert.equal(rid.headers.get('x-request-id'), 'my-trace-id-12345');
  const evil = await t.call('GET', '/api/health', { headers: { 'x-request-id': 'bad id\r\n' .replace(/[\r\n]/g, '') + '<script>' } }); assert.notEqual(evil.headers.get('x-request-id'), 'bad id<script>');
  assert.equal((await t.call('GET', '/api/worlds/bad%20id!')).status, 400);
});

test('worlds: filtering, pagination validation, ETag 304, answers never leak', async () => {
  const all = await t.call('GET', '/api/worlds');
  assert.equal(all.body.total, 6);
  assert.equal((await t.call('GET', '/api/worlds?subject=chemistry')).body.total, 1);
  assert.equal((await t.call('GET', '/api/worlds?q=orbit')).body.worlds[0].id, 'orbit-lab');
  assert.equal((await t.call('GET', '/api/worlds?limit=0')).status, 400);
  assert.equal((await t.call('GET', '/api/worlds?limit=2&limit=3')).status, 400);
  assert.equal((await t.call('GET', '/api/worlds?bogus=1')).status, 400);
  const again = await t.call('GET', '/api/worlds', { headers: { 'if-none-match': all.headers.get('etag') } }); assert.equal(again.status, 304);
  const one = await t.call('GET', '/api/worlds/gravity-drop');
  assert.ok(one.body.prediction.options.length === 3); assert.equal(JSON.stringify(one.body).includes('"correct"'), false);
});

test('auth: login success/failure, token tampering, logout revocation, register', async () => {
  assert.equal((await t.call('POST', '/api/auth/login', { body: { email: 'teacher@knowscape.dev', password: 'nope' } })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { email: 'nobody@x.io', password: 'nope' } })).status, 401);
  assert.equal((await t.call('POST', '/api/auth/login', { body: { email: 'not-an-email', password: 'x' } })).status, 400);
  assert.equal((await t.call('GET', '/api/auth/me')).status, 401);
  assert.equal((await t.call('GET', '/api/auth/me', { token: teacher + 'x' })).status, 401);
  assert.equal((await t.call('GET', '/api/auth/me', { headers: { authorization: 'Basic abc' } })).status, 401);
  const me = await t.call('GET', '/api/auth/me', { token: teacher }); assert.equal(me.body.role, 'teacher');

  const reg = await t.call('POST', '/api/auth/register', { body: { email: 'New@School.org', password: PW, name: 'Mr. Khan' } });
  assert.equal(reg.status, 201);
  assert.equal((await t.call('POST', '/api/auth/register', { body: { email: 'new@school.org', password: PW, name: 'X' } })).status, 409);
  assert.equal((await t.call('POST', '/api/auth/register', { body: { email: 'weak@school.org', password: 'short', name: 'X' } })).status, 400);
  await t.call('POST', '/api/auth/logout', { token: reg.body.token });
  assert.equal((await t.call('GET', '/api/auth/me', { token: reg.body.token })).status, 401);
});

test('auth: brute force lockout after 5 failures', async () => {
  const body = { email: 'victim@x.io', password: 'wrong' };
  for (let i = 0; i < 5; i++) assert.equal((await t.call('POST', '/api/auth/login', { body })).status, 401);
  const locked = await t.call('POST', '/api/auth/login', { body });
  assert.equal(locked.status, 429); assert.ok(locked.body.error.details.retryAfterSec > 0);
});

test('labs: validation, defaults and computed results over HTTP', async () => {
  const o = await t.call('POST', '/api/labs/orbit', { body: {} }); assert.equal(o.status, 200); assert.equal(o.body.analytic.type, 'elliptical');
  assert.equal((await t.call('POST', '/api/labs/orbit', { body: { speedRatio: -1 } })).status, 400);
  assert.equal((await t.call('POST', '/api/labs/orbit', { body: { r0: 0.5, planetRadius: 1 } })).status, 422);
  assert.equal((await t.call('POST', '/api/labs/orbit', { body: { hack: 1 } })).status, 400);
  const bal = await t.call('POST', '/api/labs/chemistry/balance', { body: { equation: 'C3H8 + O2 -> CO2 + H2O' } }); assert.equal(bal.body.balanced, 'C3H8 + 5O2 -> 3CO2 + 4H2O');
  assert.equal((await t.call('POST', '/api/labs/chemistry/balance', { body: { equation: 'Xx + O2 -> CO2' } })).status, 422);
  const ph = await t.call('POST', '/api/labs/chemistry/neutralisation', { body: { acid: { molarity: 0.1, volumeMl: 25 }, base: { molarity: 0.1, volumeMl: 25 } } });
  assert.equal(ph.body.nature, 'neutral');
  const tit = await t.call('POST', '/api/labs/chemistry/titration', { body: { acid: { molarity: 0.1, volumeMl: 25 }, base: { molarity: 0.1, volumeMl: 0 }, points: 20 } });
  assert.equal(tit.body.points.length, 21);
  const drop = await t.call('POST', '/api/labs/gravity-drop', { body: { height: 10, objects: [{ name: 'a', massKg: 5 }, { name: 'b', massKg: 0.01 }] } }); assert.equal(drop.body.winner, null);
  assert.equal((await t.call('POST', '/api/labs/binary-search', { body: { n: 1000, target: 337 } })).body.worstCaseSteps, 10);
  assert.equal((await t.call('POST', '/api/labs/pendulum', { body: { length: 1, amplitudeDeg: 180 } })).status, 400);
});

test('predictions are consistent with the physics engine', async () => {
  const o = await t.call('POST', '/api/labs/orbit', { body: { speedRatio: 0.85, angleDeg: 0 } });
  assert.equal(o.body.analytic.type === 'elliptical' ? 'ellipse' : 'x', 'ellipse');
  const cliff = await t.call('POST', '/api/labs/projectile', { body: { speed: 20, angleDeg: 45, height: 30 } });
  assert.ok(cliff.body.optimal.angleDeg < 45);
  assert.equal((await t.call('POST', '/api/labs/chemistry/neutralisation', { body: { acid: { molarity: 0.2, volumeMl: 10 }, base: { molarity: 0.2, volumeMl: 10 } } })).body.pH, 7);
  assert.equal((await t.call('POST', '/api/labs/binary-search', { body: { n: 1000 } })).body.worstCaseSteps, 10);
});

test('figures: upload, dedupe, spoofing, size and permission edge cases', async () => {
  const img = png(800, 600);
  const q = '?caption=' + encodeURIComponent('Fig 6.5 acid base flask: HCl + NaOH -> NaCl + H2O');
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { raw: img, headers: { 'content-type': 'image/png' } })).status, 401);
  const a = await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: img, headers: { 'content-type': 'image/png' } });
  assert.equal(a.status, 201); assert.equal(a.body.spec.type, 'reaction'); assert.equal(a.body.spec.image.width, 800); assert.equal(a.body.spec.equation.balanced, 'HCl + NaOH -> NaCl + H2O');
  assert.equal(a.body.ownerId, undefined);
  const dup = await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: img, headers: { 'content-type': 'image/png' } });
  assert.equal(dup.status, 200); assert.equal(dup.body.deduplicated, true); assert.equal(dup.body.id, a.body.id);
  // caption-only works, nothing at all is rejected
  assert.equal((await t.call('POST', '/api/figures/analyze?caption=pendulum%20swing', { token: teacher })).status, 201);
  assert.equal((await t.call('POST', '/api/figures/analyze', { token: teacher })).status, 400);
  // spoofed type, SVG with script, wrong content-type, tiny, huge dims
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: img, headers: { 'content-type': 'image/jpeg' } })).status, 415);
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: Buffer.from('<svg onload=alert(1)>................'), headers: { 'content-type': 'image/png' } })).status, 415);
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: img, headers: { 'content-type': 'application/pdf' } })).status, 415);
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: png(4, 4), headers: { 'content-type': 'image/png' } })).status, 422);
  assert.equal((await t.call('POST', '/api/figures/analyze' + q, { token: teacher, raw: png(50000, 50000), headers: { 'content-type': 'image/png' } })).status, 422);
  // approve flow + tenancy
  const ap = await t.call('POST', `/api/figures/${a.body.id}/approve`, { token: teacher }); assert.equal(ap.body.spec.approved_by, 'Ms. Rao');
  assert.equal((await t.call('POST', `/api/figures/${a.body.id}/approve`, { token: teacher })).status, 409);
  const other = (await t.call('POST', '/api/auth/register', { body: { email: 'other@school.org', password: PW, name: 'Other' } })).body.token;
  assert.equal((await t.call('GET', `/api/figures/${a.body.id}`, { token: other })).status, 404);
  assert.equal((await t.call('DELETE', `/api/figures/${a.body.id}`, { token: other })).status, 404);
  assert.equal((await t.call('DELETE', `/api/figures/${a.body.id}`, { token: teacher })).status, 200);
});

test('classes: join, roles, tenancy (IDOR), input sanitising, rotation', async () => {
  const j = await t.join('  <b>Aarav</b>  ');
  assert.equal(j.student.name, 'bAarav/b'); assert.ok(j.token);
  assert.equal((await t.call('POST', '/api/classes/join', { body: { code: 'WRONGCODE', name: 'X' } })).status, 404);
  assert.equal((await t.call('POST', '/api/classes/join', { body: { code: 'knw6x2p', name: '<>' } })).status, 400);
  assert.equal((await t.call('POST', '/api/classes/join', { body: { code: 'KNW6X2P', name: 'x'.repeat(41) } })).status, 400);
  assert.equal((await t.call('POST', '/api/classes/join', { body: { code: "' OR 1=1", name: 'x' } })).status, 400);
  // student cannot hit teacher routes; teacher cannot hit student routes
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/pulse', { token: j.token })).status, 403);
  assert.equal((await t.call('POST', '/api/classes/PHY-11B/events', { token: teacher, body: { type: 'lab_open' } })).status, 403);
  // other teacher can't see my class; student of other class can't either
  const other = (await t.call('POST', '/api/auth/register', { body: { email: 'idor@school.org', password: PW, name: 'Mallory' } })).body.token;
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/pulse', { token: other })).status, 404);
  assert.equal((await t.call('DELETE', '/api/classes/PHY-11B', { token: other })).status, 404);
  const mine = (await t.call('POST', '/api/classes', { token: other, body: { name: 'Chem 12-A' } })).body;
  const stranger = (await t.call('POST', '/api/classes/join', { body: { code: mine.joinCode, name: 'Zed' } })).body;
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/status', { token: stranger.token })).status, 404);
  assert.equal((await t.call('GET', `/api/classes/${mine.id}/status`, { token: stranger.token })).status, 200);
  // rotate code: old code dies
  const rot = await t.call('POST', `/api/classes/${mine.id}/join-code`, { token: other });
  assert.notEqual(rot.body.joinCode, mine.joinCode);
  assert.equal((await t.call('POST', '/api/classes/join', { body: { code: mine.joinCode, name: 'Late' } })).status, 404);
});

test('events: validation, stuck set semantics, idempotency, heatmap and mastery effects', async () => {
  const st = await t.join('Meera');
  const ev = (body, headers) => t.call('POST', '/api/classes/PHY-11B/events', { token: st.token, body, headers });
  const cell = async () => (await t.call('GET', '/api/classes/PHY-11B/pulse', { token: teacher })).body.cells.find(c => c.concept === 'Pendulum period' && c.step === 'Run').stuckStudents;
  const base = await cell();

  assert.equal((await ev({ type: 'stuck' })).status, 400);
  assert.equal((await ev({ type: 'stuck', concept: 'Nope', step: 'Run' })).status, 400);
  assert.equal((await ev({ type: 'explode' })).status, 400);
  assert.equal((await ev({ type: 'lab_open', payload: { a: { b: { c: { d: 1 } } } } })).status, 400);
  assert.equal((await ev({ type: 'lab_open', payload: JSON.parse('{"__proto__":{"x":1}}') })).status, 400);

  const stuck = { type: 'stuck', concept: 'Pendulum period', step: 'Run' };
  const r1 = await ev(stuck); assert.equal(r1.status, 201);
  await ev(stuck); await ev(stuck);                       // same student repeatedly: counted once
  assert.equal(await cell(), base + 1);
  const m1 = r1.body.masteryProbability;
  const fixed = await ev({ type: 'success', concept: 'Pendulum period', step: 'Run' });
  assert.equal(await cell(), base); assert.ok(fixed.body.masteryProbability > m1);

  // idempotency
  const key = { 'idempotency-key': 'abcdef123456' };
  const a = await ev(stuck, key), b = await ev(stuck, key);
  assert.equal(a.body.event.id, b.body.event.id); assert.equal(b.headers.get('idempotent-replay'), 'true');
  assert.equal((await ev({ ...stuck, step: 'Retest' }, key)).status, 422);
  assert.equal((await ev(stuck, { 'idempotency-key': 'x' })).status, 400);
  const feed = await t.call('GET', '/api/classes/PHY-11B/feed?limit=3', { token: teacher });
  assert.equal(feed.body.events.length, 3); assert.ok(feed.body.events[0].seq > feed.body.events[1].seq);
  const page2 = await t.call('GET', `/api/classes/PHY-11B/feed?limit=3&before=${feed.body.nextBefore}`, { token: teacher });
  assert.ok(page2.body.events.every(e => e.seq < feed.body.nextBefore));
  const mm = await t.call('GET', '/api/classes/PHY-11B/students/me/mastery', { token: st.token });
  assert.equal(mm.body.mastery.length, 6);
});

test('predictions: one per world, correctness, heatmap effect, summary', async () => {
  const st = await t.join('Kabir');
  const p = (body) => t.call('POST', '/api/classes/PHY-11B/predictions', { token: st.token, body });
  const before = (await t.call('GET', '/api/classes/PHY-11B/predictions/summary?worldId=gravity-drop', { token: teacher })).body;
  assert.equal((await p({ worldId: 'gravity-drop', answer: 'banana' })).status, 400);
  assert.equal((await p({ worldId: 'nope', answer: 'same' })).status, 404);
  const wrong = await p({ worldId: 'gravity-drop', answer: 'heavy' }); assert.equal(wrong.body.correct, false); assert.equal(wrong.body.correctAnswer, 'same');
  assert.equal((await p({ worldId: 'gravity-drop', answer: 'same' })).status, 409);
  const after = (await t.call('GET', '/api/classes/PHY-11B/predictions/summary?worldId=gravity-drop', { token: teacher })).body;
  assert.equal(after.total, before.total + 1); assert.equal(after.breakdown.heavy.count, before.breakdown.heavy.count + 1);
  assert.ok(before.breakdown.heavy.percent >= 60);   // simulated cohort matches the dashboard story (62% wrong)
});

test('explanations: NLP verdict drives stuck state and misconception report', async () => {
  const st = await t.join('Ishita');
  const ex = (text) => t.call('POST', '/api/classes/PHY-11B/explanations', { token: st.token, body: { concept: 'Gravity ignores mass', text } });
  const bad = await ex('Heavier things have more gravity pulling on them so they land first'); assert.equal(bad.body.verdict, 'misconception'); assert.ok(bad.body.correctIdea);
  assert.equal((await ex('zzz qqq www')).body.verdict, 'unclear');
  assert.equal((await ex('hi')).status, 400);
  const good = await ex('All objects fall with the same acceleration regardless of mass without air resistance'); assert.equal(good.body.verdict, 'correct'); assert.ok(good.body.masteryProbability > bad.body.masteryProbability);
  const rep = await t.call('GET', '/api/classes/PHY-11B/misconceptions', { token: teacher }); assert.ok(rep.body.total >= 1);
  const next = await t.call('GET', '/api/classes/PHY-11B/students/me/next', { token: st.token }); assert.equal(next.body.done, false); assert.ok(next.body.world.id);
});

test('teacher tools: drill-down, assignments idempotent, roster, remove student', async () => {
  const cell = await t.call('GET', '/api/classes/PHY-11B/pulse/cell?concept=Orbital%20speed&step=Change', { token: teacher });
  assert.equal(cell.body.suggestedFixLab.id, 'orbit-lab'); assert.ok(cell.body.wrongIdeas.length >= 2);
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/pulse/cell?concept=Bogus&step=Run', { token: teacher })).status, 400);
  const a1 = await t.call('POST', '/api/classes/PHY-11B/assignments', { token: teacher, body: { concept: 'Orbital speed', step: 'Change' } });
  const a2 = await t.call('POST', '/api/classes/PHY-11B/assignments', { token: teacher, body: { concept: 'Orbital speed', step: 'Change' } });
  assert.equal(a1.status, 201); assert.equal(a2.status, 200); assert.equal(a2.body.deduplicated, true); assert.equal(a2.body.id, a1.body.id);
  const pulse = (await t.call('GET', '/api/classes/PHY-11B/pulse', { token: teacher })).body;
  assert.equal(pulse.topBlocker.concept, 'Gravity ignores mass'); assert.equal(pulse.topBlocker.step, 'Predict'); assert.ok(pulse.topBlocker.percent >= 40); assert.equal(pulse.cells.length, 36);

  const st = await t.join('Removable');
  await t.call('POST', '/api/classes/PHY-11B/events', { token: st.token, body: { type: 'stuck', concept: 'Pendulum period', step: 'Explain' } });
  const roster = await t.call('GET', '/api/classes/PHY-11B/students', { token: teacher });
  assert.ok(roster.body.students.some(s => s.id === st.student.id));
  assert.equal((await t.call('DELETE', `/api/classes/PHY-11B/students/${st.student.id}`, { token: teacher })).status, 200);
  assert.equal((await t.call('GET', '/api/auth/me', { token: st.token })).status, 401);   // token dies with the account
});

test('class lifecycle: create, cap, cascade delete', async () => {
  const tk = (await t.call('POST', '/api/auth/register', { body: { email: 'life@school.org', password: PW, name: 'Life' } })).body.token;
  assert.equal((await t.call('POST', '/api/classes', { token: tk, body: { name: 'ab' } })).status, 400);
  const c = (await t.call('POST', '/api/classes', { token: tk, body: { name: 'Maths 9' } })).body;
  assert.match(c.joinCode, /^[A-HJKMNP-Z2-9]{7}$/);
  const s1 = await t.call('POST', '/api/classes/join', { body: { code: c.joinCode, name: 'S1' } });
  await t.call('POST', `/api/classes/${c.id}/events`, { token: s1.body.token, body: { type: 'lab_open' } });
  const del = await t.call('DELETE', `/api/classes/${c.id}`, { token: tk });
  assert.equal(del.body.studentsRemoved, 1);
  assert.equal((await t.call('GET', `/api/classes/${c.id}/status`, { token: tk })).status, 404);
  assert.equal((await t.call('GET', '/api/auth/me', { token: s1.body.token })).status, 401);
});

test('SSE: single-use ticket, live delivery, replay with Last-Event-ID', async () => {
  const tk = (await t.call('POST', '/api/classes/PHY-11B/stream-ticket', { token: teacher })).body;
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/stream?ticket=' + 'a'.repeat(30))).status, 401);
  const ctrl = new AbortController();
  const res = await fetch(t.base + tk.url, { signal: ctrl.signal });
  assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/event-stream/);
  assert.equal((await t.call('GET', tk.url)).status, 401);                    // ticket is single use

  const st = await t.join('Live');
  await t.call('POST', '/api/classes/PHY-11B/events', { token: st.token, body: { type: 'gravity_change', payload: { value: 1.6 } } });
  const reader = res.body.getReader(); let buf = '';
  const deadline = Date.now() + 3000;
  while (!/event: activity/.test(buf) && Date.now() < deadline) { const { value, done } = await reader.read(); if (done) break; buf += Buffer.from(value).toString(); }
  ctrl.abort();
  assert.match(buf, /event: hello/); assert.match(buf, /changed gravity to 1\.6x/);

  // replay: reconnect asking for events after id 0
  const tk2 = (await t.call('POST', '/api/classes/PHY-11B/stream-ticket', { token: teacher })).body;
  const c2 = new AbortController();
  const r2 = await fetch(t.base + tk2.url, { signal: c2.signal, headers: { 'last-event-id': '0' } });
  let b2 = ''; const rd = r2.body.getReader(); const d2 = Date.now() + 3000;
  while (!/gravity/.test(b2) && Date.now() < d2) { const { value, done } = await rd.read(); if (done) break; b2 += Buffer.from(value).toString(); }
  c2.abort(); assert.match(b2, /changed gravity/);
});

test('global limiter and body-less POST edge cases do not crash the server', async () => {
  assert.equal((await t.call('POST', '/api/labs/orbit')).status, 200);   // no body at all => defaults
  assert.equal((await t.call('POST', '/api/labs/orbit', { body: '[]', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await t.call('POST', '/api/labs/orbit', { body: '"str"', headers: { 'content-type': 'application/json' } })).status, 400);
  assert.equal((await t.call('GET', '/api/health')).status, 200);
});
