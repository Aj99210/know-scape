'use strict';
// Class Pulse analytics, assignments and reports.
const db = require('../../store/db');
const hub = require('../../lib/hub');
const { created } = require('../../lib/router');
const { s } = require('../../lib/schema');
const pulse = require('../../domain/pulse');
const srs = require('../../domain/srs');
const { buildReport } = require('../../domain/insights');
const { CONCEPTS, STEPS, WORLDS, IDEAS } = require('../../store/seed');
const { notFound } = require('../../lib/errors');
const { api, CONCEPT, classFor, studentOf, worldOf, publicEvent, groupsFor, csvCell, STEP } = require('./shared');

// ---------- Teacher: analytics ----------
api.get('/:classId/pulse', { summary: 'Class Pulse heatmap: % of class stuck per concept x step', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const cells = pulse.cells(state, cls);
  const topBlocker = cells.reduce((a, b) => (b.percent > a.percent ? b : a), cells[0]);
  return { classId: cls.id, students: pulse.totalStudents(state, cls), active: pulse.activeCount(state, cls), simulatedCohort: !!cls.simulated, concepts: CONCEPTS, steps: STEPS, cells, topBlocker, generatedAt: new Date().toISOString() };
});

api.get('/:classId/pulse/cell', {
  summary: 'Drill into one heatmap cell: who is stuck, common wrong ideas, suggested fix lab', auth: 'teacher',
  query: s.object({ concept: CONCEPT, step: STEP }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { concept, step } = req.valid.query;
  const cell = pulse.cells(state, cls).find(c => c.concept === concept && c.step === step);
  const names = Object.keys((state.stuck[cls.id] || {})[pulse.key(concept, step)] || {}).map(id => (studentOf(state, id) || {}).name).filter(Boolean);
  const w = WORLDS.find(x => x.concept === concept);
  return { ...cell, stuckNamedStudents: names, wrongIdeas: IDEAS[concept].wrong, suggestedFixLab: { id: w.id, title: w.title } };
});

api.get('/:classId/misconceptions', { summary: 'Most common misconceptions detected from student explanations', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const counts = new Map();
  for (const e of state.events) if (e.classId === cls.id && e.type === 'explanation' && e.payload.verdict === 'misconception') {
    const k = `${e.concept}|${e.payload.matched}`; counts.set(k, (counts.get(k) || 0) + 1);
  }
  const list = [...counts].map(([k, n]) => { const [concept, idea] = k.split('|'); return { concept, misconception: idea, students: n }; }).sort((a, b) => b.students - a.students);
  return { total: list.length, misconceptions: list };
});

api.get('/:classId/predictions/summary', {
  summary: 'Prediction breakdown for a world (includes the simulated cohort for the demo class)', auth: 'teacher',
  query: s.object({ worldId: s.string({ min: 1, max: 40 }).def('gravity-drop') }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { worldId } = req.valid.query;
  const world = worldOf(worldId);
  if (!world || !world.prediction) throw notFound('World has no prediction question');
  const counts = Object.fromEntries(world.prediction.options.map(o => [o, ((cls.simulated && cls.simulated.predictions && cls.simulated.predictions[worldId]) || {})[o] || 0]));
  for (const p of state.predictions) if (p.classId === cls.id && p.worldId === worldId) counts[p.answer] = (counts[p.answer] || 0) + 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  return { worldId, question: world.prediction.question, total, breakdown: Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, { count: n, percent: pct(n) }])), correctAnswer: world.prediction.correct, correctPercent: pct(counts[world.prediction.correct] || 0) };
});

api.get('/:classId/feed', {
  summary: 'Activity feed, newest first, cursor-paginated by seq (?before=)', auth: 'teacher',
  query: s.object({ limit: s.number({ int: true, min: 1, max: 100 }).def(20), before: s.number({ int: true, min: 1 }).opt() }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { limit, before } = req.valid.query;
  const out = [];
  for (let i = state.events.length - 1; i >= 0 && out.length < limit; i--) {
    const e = state.events[i];
    if (e.classId === cls.id && (before === undefined || e.seq < before)) out.push(publicEvent(e));
  }
  return { events: out, nextBefore: out.length === limit ? out[out.length - 1].seq : null };
});

api.post('/:classId/assignments', {
  summary: 'Assign a fix lab for a concept/step (idempotent: re-assigning returns the existing assignment)', auth: 'teacher', status: 201,
  body: s.object({ concept: CONCEPT, step: STEP }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { concept, step } = req.valid.body;
  const dup = state.assignments.find(a => a.classId === cls.id && a.concept === concept && a.step === step);
  if (dup) return { __status: 200, body: { ...dup, deduplicated: true } };
  const w = WORLDS.find(x => x.concept === concept);
  const a = { id: db.id('asg'), classId: cls.id, concept, step, worldId: w.id, worldTitle: w.title, at: new Date().toISOString() };
  state.assignments.push(a); db.save();
  hub.publish(cls.id, 'assignment', a);
  return created(a);
});

api.get('/:classId/students/me/review-queue', { summary: 'Spaced-repetition queue (SM-2): concepts due for retest now and coming up', auth: 'student' }, (req) => {
  const { state, cls } = classFor(req);
  return srs.queue(((state.reviews[cls.id] || {})[req.user.id]) || {});
});

api.get('/:classId/groups', { summary: 'Cluster students by mastery profile (k-means + silhouette) with a suggested fix lab per group', auth: 'teacher', rate: { capacity: 30, perMinute: 30, perUser: true } }, (req) => {
  const { state, cls } = classFor(req);
  return groupsFor(state, cls);
});

api.get('/:classId/timeline', {
  summary: 'Per-minute activity counts for the last N minutes (stuck / success / other)', auth: 'teacher',
  query: s.object({ minutes: s.number({ int: true, min: 5, max: 240 }).def(30) }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { minutes } = req.valid.query;
  const end = Math.floor(Date.now() / 60000), buckets = Array.from({ length: minutes }, (_, i) => ({ t: new Date((end - minutes + 1 + i) * 60000).toISOString(), stuck: 0, success: 0, other: 0 }));
  for (let i = state.events.length - 1; i >= 0; i--) {
    const e = state.events[i], idx = Math.floor(Date.parse(e.at) / 60000) - (end - minutes + 1);
    if (idx < 0) break;
    if (e.classId !== cls.id || idx >= minutes) continue;
    buckets[idx][e.type === 'stuck' ? 'stuck' : e.type === 'success' ? 'success' : 'other']++;
  }
  return { minutes, buckets };
});

api.get('/:classId/alerts', { summary: 'Detected activity spikes (EWMA z-score anomaly detector), newest first', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  return { alerts: state.alerts.filter(a => a.classId === cls.id).slice(-50).reverse() };
});

api.get('/:classId/report', { summary: 'Plain-language teaching brief with recommended actions', auth: 'teacher', rate: { capacity: 30, perMinute: 30, perUser: true } }, (req) => {
  const { state, cls } = classFor(req);
  const cells = pulse.cells(state, cls);
  const world = WORLDS.find(w => w.prediction);
  const base = (cls.simulated && cls.simulated.predictions && cls.simulated.predictions['gravity-drop']) || {};
  const counts = Object.fromEntries(world.prediction.options.map(o => [o, base[o] || 0]));
  for (const p of state.predictions) if (p.classId === cls.id && p.worldId === world.id) counts[p.answer] = (counts[p.answer] || 0) + 1;
  const total = Object.values(counts).reduce((a, b) => a + b, 0), pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  const predictions = { total, question: world.prediction.question, correctAnswer: world.prediction.correct, breakdown: Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, { count: n, percent: pct(n) }])) };
  const mis = new Map();
  for (const e of state.events) if (e.classId === cls.id && e.type === 'explanation' && e.payload.verdict === 'misconception') { const k = `${e.concept}|${e.payload.matched}`; mis.set(k, (mis.get(k) || 0) + 1); }
  const misconceptions = [...mis].map(([k, n]) => ({ concept: k.split('|')[0], misconception: k.split('|')[1], students: n })).sort((a, b) => b.students - a.students);
  const g = groupsFor(state, cls);
  const alerts = state.alerts.filter(a => a.classId === cls.id).slice(-5).reverse();
  return { ...buildReport({ cls, total: pulse.totalStudents(state, cls), cells, predictions, misconceptions, groups: g, alerts }), generatedAt: new Date().toISOString() };
});

api.get('/:classId/export.csv', { summary: 'CSV export of the roster with mastery per concept (formula-injection safe)', auth: 'teacher', rate: { capacity: 10, perMinute: 10, perUser: true } }, (req, res) => {
  const { state, cls } = classFor(req);
  const head = ['student_id', 'name', 'joined_at', 'average_mastery', ...CONCEPTS.map(c => `mastery:${c}`), 'currently_stuck_cells'];
  const rows = state.students.filter(x => x.classId === cls.id).map(x => {
    const m = pulse.mastery(state, cls.id, x.id);
    const stuck = Object.values(state.stuck[cls.id] || {}).filter(set => set[x.id]).length;
    return [x.id, x.name, x.joinedAt, (m.reduce((a, b) => a + b.probability, 0) / m.length).toFixed(3), ...m.map(v => v.probability), stuck];
  });
  const safeName = String(cls.id).replace(/[^A-Za-z0-9_-]/g, '');
  res.set('Content-Disposition', `attachment; filename="knowscape-${safeName}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.type('text/csv').send([head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
});
