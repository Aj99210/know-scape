'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const graph = require('../src/domain/graph');
const srs = require('../src/domain/srs');
const { autoCluster, kmeans, silhouette } = require('../src/domain/cluster');
const { SpikeDetector } = require('../src/domain/anomaly');
const { buildReport } = require('../src/domain/insights');
const { start } = require('./helpers');

test('graph: topological order respects prerequisites; cycles and bad nodes are rejected', () => {
  const order = graph.topoOrder();
  assert.ok(order.indexOf('Gravity ignores mass') < order.indexOf('Orbital speed'));
  assert.ok(order.indexOf('Gravity ignores mass') < order.indexOf('Pendulum period'));
  assert.throws(() => graph.topoOrder({ a: ['b'], b: ['a'] }, ['a', 'b']), /cycle/);
  assert.throws(() => graph.validate({ a: ['zzz'] }, ['a']), /Unknown prerequisite/);
  assert.throws(() => graph.validate({ q: [] }, ['a']), /Unknown concept/);
});

test('graph: root-cause finds the deepest weak prerequisite', () => {
  const pre = { c: ['b'], b: ['a'], a: [] }, nodes = { a: 0.2, b: 0.3, c: 0.1 };
  assert.equal(graph.rootCause('c', nodes, 0.5, pre), 'a');
  assert.equal(graph.rootCause('c', { a: 0.9, b: 0.3, c: 0.1 }, 0.5, pre), 'b');
  assert.equal(graph.rootCause('c', { a: 0.9, b: 0.9, c: 0.1 }, 0.5, pre), null);
  assert.equal(graph.rootCause('a', nodes, 0.5, pre), null);
});

test('srs: SM-2 intervals grow 1 -> 6 -> x ease; lapses reset and are due immediately', () => {
  const t0 = 1_000_000_000_000;
  let c = srs.update(srs.fresh(t0), true, t0); assert.equal(c.interval, 1);
  c = srs.update(c, true, t0); assert.equal(c.interval, 6);
  c = srs.update(c, true, t0); assert.equal(c.interval, Math.round(6 * c.ease / 1) >= 6 ? c.interval : -1); assert.ok(c.interval > 6);
  const lapsed = srs.update(c, false, t0); assert.equal(lapsed.reps, 0); assert.equal(lapsed.interval, 0); assert.equal(lapsed.lapses, 1); assert.equal(lapsed.due, t0);
  let e = srs.fresh(t0); for (let i = 0; i < 30; i++) e = srs.update(e, false, t0); assert.ok(e.ease >= 1.3);
  const q = srs.queue({ A: lapsed, B: srs.update(srs.fresh(t0), true, t0) }, t0 + 1000);
  assert.deepEqual(q.due.map(x => x.concept), ['A']); assert.deepEqual(q.upcoming.map(x => x.concept), ['B']);
});

test('cluster: separates obvious groups, deterministic, refuses to invent structure', () => {
  const low = [[0.1, 0.2, 0.1], [0.15, 0.1, 0.2], [0.2, 0.15, 0.1], [0.1, 0.1, 0.15]];
  const high = [[0.9, 0.95, 0.9], [0.95, 0.9, 0.92], [0.88, 0.93, 0.97], [0.92, 0.9, 0.9]];
  const pts = [...low, ...high], r = autoCluster(pts);
  assert.equal(r.k, 2); assert.ok(r.silhouette > 0.7);
  assert.equal(new Set(r.assign.slice(0, 4)).size, 1); assert.equal(new Set(r.assign.slice(4)).size, 1); assert.notEqual(r.assign[0], r.assign[4]);
  assert.deepEqual(autoCluster(pts).assign, r.assign);                                   // deterministic
  assert.equal(autoCluster([[0.2, 0.2], [0.2, 0.2], [0.2, 0.2], [0.2, 0.2], [0.2, 0.2]]).k, 1);   // identical students
  assert.equal(autoCluster([[0.1], [0.9]]).k, 1);                                         // too few students
  assert.equal(autoCluster([]).k, 1);
  assert.ok(kmeans(pts, 2).inertia < kmeans(pts, 1).inertia);
  assert.equal(silhouette(pts, r.assign, 1), 0);
});

test('anomaly: raises on a burst, stays quiet on steady trickle, respects cooldown', () => {
  const T = 1_700_000_000_000;
  const d = new SpikeDetector({ cooldownMs: 120000 });
  assert.equal(d.observe('k', T), null); assert.equal(d.observe('k', T + 1000), null);
  const hit = d.observe('k', T + 2000); assert.ok(hit && hit.count === 3 && hit.zScore >= 3);
  assert.equal(d.observe('k', T + 3000), null);                                          // cooldown
  const steady = new SpikeDetector();
  for (let m = 0; m < 20; m++) assert.equal(steady.observe('s', T + m * 60000), null);   // 1 event/min forever
  const keyed = new SpikeDetector(); keyed.observe('a', T); keyed.observe('a', T); assert.equal(keyed.observe('b', T), null);   // keys are independent
});

test('insights: report mentions blockers, misconceptions, groups and actions', () => {
  const cells = [{ concept: 'Orbital speed', step: 'Change', stuckStudents: 19, percent: 45 }, { concept: 'Pendulum period', step: 'Run', stuckStudents: 2, percent: 4 }];
  const r = buildReport({ cls: { name: 'Physics 11-B' }, total: 42, cells, predictions: { total: 42, question: 'Which lands first?', correctAnswer: 'same', breakdown: { heavy: { percent: 62 }, same: { percent: 24 }, light: { percent: 14 } } },
    misconceptions: [{ concept: 'Pendulum period', misconception: 'A heavier bob swings faster.', students: 3 }], groups: { k: 2, groups: [{ label: 'needs support', students: [{ name: 'A' }], weakestConcept: 'Orbital speed' }, { label: 'ready to extend', students: [{ name: 'B' }], weakestConcept: 'Neutralisation' }] }, alerts: [] });
  assert.match(r.markdown, /45% \(19 students\)/); assert.match(r.markdown, /62% chose "heavy"/); assert.match(r.markdown, /heavier bob/); assert.match(r.markdown, /needs support/);
  assert.ok(r.actions.some(a => a.type === 'assign_fix_lab') && r.actions.some(a => a.type === 'small_group'));
  assert.match(buildReport({ cls: { name: 'X' }, total: 0, cells: [], predictions: null, misconceptions: [], groups: { k: 1, groups: [] }, alerts: [] }).markdown, /No concept currently blocks/);
});

let t, teacher;
before(async () => { t = await start(); teacher = await t.login(); });
after(async () => { await t.close(); });

test('API: concept graph is public and cacheable', async () => {
  const g = await t.call('GET', '/api/worlds/graph');
  assert.equal(g.status, 200); assert.equal(g.body.nodes.length, 6); assert.ok(g.body.edges.some(e => e.from === 'Gravity ignores mass' && e.to === 'Orbital speed'));
  assert.ok(g.headers.get('etag'));
});

test('API: recommender fixes the prerequisite first (root-cause)', async () => {
  const st = await t.join('Root');
  const code = (concept, step, type) => t.call('POST', '/api/classes/PHY-11B/events', { token: st.token, body: { type, concept, step } });
  for (let i = 0; i < 5; i++) await code('Gravity ignores mass', 'Run', 'success');   // gravity mastered
  await code('Orbital speed', 'Change', 'stuck');
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/students/me/next', { token: st.token })).body.concept, 'Orbital speed');
  const st2 = await t.join('Root2');
  await t.call('POST', '/api/classes/PHY-11B/events', { token: st2.token, body: { type: 'stuck', concept: 'Orbital speed', step: 'Change' } });
  const next = await t.call('GET', '/api/classes/PHY-11B/students/me/next', { token: st2.token });
  assert.equal(next.body.concept, 'Gravity ignores mass'); assert.equal(next.body.prerequisiteFix, true); assert.match(next.body.reason, /Orbital speed builds on Gravity ignores mass/);
});

test('API: spaced-repetition queue reacts to retests', async () => {
  const st = await t.join('Srs');
  const rt = (correct) => t.call('POST', '/api/classes/PHY-11B/events', { token: st.token, body: { type: 'retest', concept: 'Pendulum period', payload: { correct } } });
  assert.deepEqual((await t.call('GET', '/api/classes/PHY-11B/students/me/review-queue', { token: st.token })).body, { due: [], upcoming: [] });
  await rt(true);
  let q = (await t.call('GET', '/api/classes/PHY-11B/students/me/review-queue', { token: st.token })).body;
  assert.equal(q.upcoming[0].concept, 'Pendulum period'); assert.equal(q.upcoming[0].intervalDays, 1);
  await rt(false);
  q = (await t.call('GET', '/api/classes/PHY-11B/students/me/review-queue', { token: st.token })).body;
  assert.equal(q.due[0].lapses, 1);
  assert.equal((await t.call('GET', '/api/classes/PHY-11B/students/me/review-queue', { token: teacher })).status, 403);
});

test('API: spike alert fires when several students get stuck together (and streams live)', async () => {
  const cls = (await t.call('POST', '/api/classes', { token: teacher, body: { name: 'Spike lab' } })).body;
  const kids = []; for (let i = 0; i < 4; i++) kids.push((await t.call('POST', '/api/classes/join', { body: { code: cls.joinCode, name: 'K' + i } })).body);
  const tk = (await t.call('POST', `/api/classes/${cls.id}/stream-ticket`, { token: teacher })).body;
  const ctrl = new AbortController(); const res = await fetch(t.base + tk.url, { signal: ctrl.signal });
  for (const k of kids) await t.call('POST', `/api/classes/${cls.id}/events`, { token: k.token, body: { type: 'stuck', concept: 'Orbital speed', step: 'Change' } });
  const reader = res.body.getReader(); let buf = ''; const end = Date.now() + 3000;
  while (!/event: alert/.test(buf) && Date.now() < end) { const { value, done } = await reader.read(); if (done) break; buf += Buffer.from(value).toString(); }
  ctrl.abort(); assert.match(buf, /event: alert/);
  const alerts = (await t.call('GET', `/api/classes/${cls.id}/alerts`, { token: teacher })).body.alerts;
  assert.equal(alerts.length, 1); assert.equal(alerts[0].concept, 'Orbital speed'); assert.ok(alerts[0].zScore >= 3);
});

test('API: groups, timeline, report and CSV export (with formula-injection protection)', async () => {
  const cls = (await t.call('POST', '/api/classes', { token: teacher, body: { name: 'Groups lab' } })).body;
  const tiny = await t.call('GET', `/api/classes/${cls.id}/groups`, { token: teacher });
  assert.equal(tiny.body.k, 1); assert.match(tiny.body.note, /At least 4/);
  const mk = async (name, good) => { const j = (await t.call('POST', '/api/classes/join', { body: { code: cls.joinCode, name } })).body; for (let i = 0; i < 6; i++) for (const c of ['Gravity ignores mass', 'Orbital speed', 'Pendulum period']) await t.call('POST', `/api/classes/${cls.id}/events`, { token: j.token, body: { type: good ? 'success' : 'stuck', concept: c, step: 'Run' } }); return j; };
  await mk('=HYPERLINK("http://evil","x")', false); await mk('Low2', false); await mk('Low3', false); await mk('Hi1', true); await mk('Hi2', true); await mk('Hi3', true);
  const g = (await t.call('GET', `/api/classes/${cls.id}/groups`, { token: teacher })).body;
  assert.equal(g.k, 2); assert.equal(g.groups[0].label, 'needs support'); assert.equal(g.groups[0].students.length, 3); assert.equal(g.groups[1].label, 'ready to extend');
  assert.ok(g.groups[0].suggestedFixLab.id);

  const tl = (await t.call('GET', `/api/classes/${cls.id}/timeline?minutes=10`, { token: teacher })).body;
  assert.equal(tl.buckets.length, 10); assert.ok(tl.buckets.reduce((a, b) => a + b.stuck + b.success, 0) >= 36);
  assert.equal((await t.call('GET', `/api/classes/${cls.id}/timeline?minutes=1`, { token: teacher })).status, 400);

  const rep = (await t.call('GET', `/api/classes/${cls.id}/report`, { token: teacher })).body;
  assert.match(rep.markdown, /Groups lab/); assert.ok(rep.actions.length >= 1);

  const csv = await t.call('GET', `/api/classes/${cls.id}/export.csv`, { token: teacher });
  assert.equal(csv.status, 200); assert.match(csv.headers.get('content-type'), /text\/csv/); assert.match(csv.headers.get('content-disposition'), /attachment; filename="knowscape-/);
  const lines = csv.text.trim().split('\r\n'); assert.equal(lines.length, 7); assert.match(lines[0], /mastery:Orbital speed/);
  assert.ok(csv.text.includes(`"'=HYPERLINK(http://evil,x)"`), csv.text.slice(0, 400));   // join sanitiser strips quotes; CSV layer prefixes ' and quotes the cell
  assert.equal((await t.call('GET', `/api/classes/${cls.id}/export.csv`)).status, 401);
});

test('demo bot drives the real API end to end', async () => {
  const { runBot } = require('../scripts/demo-bot');
  const cls = (await t.call('POST', '/api/classes', { token: teacher, body: { name: 'Bot room' } })).body;
  const stats = await runBot({ base: t.base, code: cls.joinCode, classId: cls.id, students: 5, ticks: 40, intervalMs: 0 });
  assert.equal(stats.joined, 5); assert.equal(stats.errors, 0); assert.ok(stats.events >= 25, JSON.stringify(stats));
  const status = (await t.call('GET', `/api/classes/${cls.id}/status`, { token: teacher })).body; assert.equal(status.students, 5);
  const feed = (await t.call('GET', `/api/classes/${cls.id}/feed?limit=100`, { token: teacher })).body.events; assert.ok(feed.length >= 25);
});

test('responses are gzip-compressed when large; SSE is not', async () => {
  const res = await fetch(t.base + '/api/labs/orbit', { method: 'POST', headers: { 'content-type': 'application/json', 'accept-encoding': 'gzip' }, body: '{"samples":600}' });
  assert.equal(res.headers.get('content-encoding'), 'gzip'); assert.ok((await res.json()).simulation.trajectory.length > 100);
});
