'use strict';
const crypto = require('crypto');
const db = require('../store/db');
const config = require('../config');
const hub = require('../lib/hub');
const { createRouter, created } = require('../lib/router');
const { s } = require('../lib/schema');
const { issue } = require('../middleware/auth');
const pulse = require('../domain/pulse');
const { analyse } = require('../domain/textmatch');
const srs = require('../domain/srs');
const { autoCluster } = require('../domain/cluster');
const { SpikeDetector } = require('../domain/anomaly');
const { buildReport } = require('../domain/insights');
const { CONCEPTS, STEPS, WORLDS, IDEAS } = require('../store/seed');
const { notFound, conflict, badRequest, unauthorized, unavailable } = require('../lib/errors');

const api = createRouter('/api/classes', 'Classes');
const CONCEPT = s.enumOf(CONCEPTS), STEP = s.enumOf(STEPS);
const EVENT_TYPES = ['stuck', 'success', 'gravity_change', 'orbit_launch', 'retest', 'lab_open'];
const detector = new SpikeDetector();
const tickets = new Map(); // ticket -> {userId, classId, exp}
setInterval(() => { const t = Date.now(); for (const [k, v] of tickets) if (v.exp < t) tickets.delete(k); }, 30000).unref();

// Resolve a class and enforce tenancy: teachers must own it, students must belong to it. Both get a plain 404 otherwise.
function classFor(req) {
  const state = db.get();
  const cls = state.classes.find(c => c.id === req.params.classId);
  const allowed = cls && ((req.user.role === 'teacher' && cls.ownerId === req.user.id) || (req.user.role === 'student' && req.user.cid === cls.id));
  if (!allowed) throw notFound('Class not found');
  return { state, cls };
}
const studentOf = (state, id) => state.students.find(x => x.id === id);
const worldOf = (id) => WORLDS.find(w => w.id === id);
const classSummary = (state, c) => ({ id: c.id, name: c.name, joinCode: c.joinCode, students: pulse.totalStudents(state, c), simulated: !!c.simulated, createdAt: c.createdAt });

function recordEvent(state, cls, student, type, fields) {
  const e = { seq: db.nextSeq(), id: db.id('ev'), classId: cls.id, studentId: student.id, studentName: student.name, type, at: new Date().toISOString(), ...fields };
  state.events.push(e);
  if (state.events.length > 6000) state.events.splice(0, 1000);
  return e;
}
const publicEvent = ({ seq, id, studentName, type, at, concept, step, message }) => ({ seq, id, student: studentName, type, at, concept, step, message });


// Records a spaced-repetition review and returns the updated card.
function reviewCard(state, cid, sid, concept, correct) {
  const byStudent = ((state.reviews[cid] = state.reviews[cid] || {})[sid] = state.reviews[cid][sid] || {});
  byStudent[concept] = srs.update(byStudent[concept] || srs.fresh(Date.now()), correct, Date.now());
  return byStudent[concept];
}
// Feeds a "stuck" signal to the spike detector; stores and broadcasts an alert when it fires.
function checkSpike(state, cls, concept, step) {
  const hit = detector.observe(`${cls.id}|${concept}|${step}`);
  if (!hit) return null;
  const alert = { id: db.id('alr'), classId: cls.id, concept, step, at: new Date().toISOString(), ...hit };
  state.alerts.push(alert); if (state.alerts.length > 300) state.alerts.splice(0, 100);
  hub.publish(cls.id, 'alert', alert);
  return alert;
}
function groupsFor(state, cls) {
  const students = state.students.filter(x => x.classId === cls.id);
  const vectors = students.map(x => pulse.mastery(state, cls.id, x.id).map(m => m.probability));
  const r = autoCluster(vectors);
  const groups = [...Array(r.k).keys()].map(g => {
    const members = students.filter((_, i) => r.assign[i] === g), vs = vectors.filter((_, i) => r.assign[i] === g);
    const mean = CONCEPTS.map((c, d) => vs.length ? vs.reduce((a, v) => a + v[d], 0) / vs.length : 0);
    const weakest = CONCEPTS[mean.indexOf(Math.min(...mean))] || null;
    const lab = weakest && WORLDS.find(w => w.concept === weakest);
    return { id: g, students: members.map(m => ({ id: m.id, name: m.name })), averageMastery: vs.length ? Math.round((mean.reduce((a, b) => a + b, 0) / mean.length) * 1000) / 1000 : 0,
      centroid: Object.fromEntries(CONCEPTS.map((c, d) => [c, Math.round(mean[d] * 1000) / 1000])), weakestConcept: weakest, suggestedFixLab: lab ? { id: lab.id, title: lab.title } : null };
  }).sort((a, b) => a.averageMastery - b.averageMastery);
  const names = r.k === 1 ? ['all students'] : r.k === 2 ? ['needs support', 'ready to extend'] : groups.map((_, i) => (i === 0 ? 'needs support' : i === groups.length - 1 ? 'ready to extend' : 'developing'));
  groups.forEach((g, i) => { g.label = names[i]; });
  return { k: r.k, silhouette: r.silhouette, studentCount: students.length, note: students.length < 4 ? 'At least 4 students are needed to detect groups.' : r.k === 1 ? 'No clear subgroups found.' : undefined, groups };
}
const csvCell = (v) => {
  let t = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;                       // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

// ---------- Teacher: manage classes ----------
api.post('/', { summary: 'Create a class', auth: 'teacher', status: 201, body: s.object({ name: s.string({ min: 3, max: 60 }) }) }, (req) => {
  const state = db.get();
  if (state.classes.filter(c => c.ownerId === req.user.id).length >= config.limits.maxClassesPerTeacher) throw conflict(`Class limit reached (${config.limits.maxClassesPerTeacher})`);
  const cls = { id: `cls_${crypto.randomBytes(5).toString('hex')}`, name: req.valid.body.name, ownerId: req.user.id, joinCode: db.newJoinCode(), createdAt: new Date().toISOString() };
  state.classes.push(cls); db.save();
  return created(classSummary(state, cls));
});

api.get('/', { summary: 'List my classes', auth: 'teacher' }, (req) => {
  const state = db.get();
  return { classes: state.classes.filter(c => c.ownerId === req.user.id).map(c => classSummary(state, c)) };
});

api.delete('/:classId', { summary: 'Delete a class and ALL its data (students, events, mastery). Closes live streams.', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const gone = new Set(state.students.filter(x => x.classId === cls.id).map(x => x.id));
  state.classes = state.classes.filter(c => c !== cls);
  state.students = state.students.filter(x => x.classId !== cls.id);
  state.events = state.events.filter(e => e.classId !== cls.id);
  state.predictions = state.predictions.filter(p => p.classId !== cls.id);
  state.assignments = state.assignments.filter(a => a.classId !== cls.id);
  delete state.stuck[cls.id]; delete state.mastery[cls.id]; delete state.reviews[cls.id];
  state.alerts = state.alerts.filter(a => a.classId !== cls.id);
  hub.drop(cls.id); db.save();
  return { deleted: true, studentsRemoved: gone.size };
});

api.post('/:classId/join-code', { summary: 'Rotate the join code (old code stops working immediately)', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  cls.joinCode = db.newJoinCode(); db.save();
  return classSummary(state, cls);
});

api.get('/:classId/students', { summary: 'Roster with average mastery', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const students = state.students.filter(x => x.classId === cls.id).map(x => {
    const m = pulse.mastery(state, cls.id, x.id);
    return { id: x.id, name: x.name, joinedAt: x.joinedAt, averageMastery: Math.round((m.reduce((a, b) => a + b.probability, 0) / m.length) * 1000) / 1000 };
  });
  return { total: students.length, students };
});

api.delete('/:classId/students/:studentId', { summary: 'Remove a student and their data (their token stops working immediately)', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const st = studentOf(state, req.params.studentId);
  if (!st || st.classId !== cls.id) throw notFound('Student not found');
  state.students = state.students.filter(x => x !== st);
  state.events = state.events.filter(e => e.studentId !== st.id);
  state.predictions = state.predictions.filter(p => p.studentId !== st.id);
  if (state.mastery[cls.id]) delete state.mastery[cls.id][st.id];
  if (state.reviews[cls.id]) delete state.reviews[cls.id][st.id];
  for (const set of Object.values(state.stuck[cls.id] || {})) delete set[st.id];
  hub.publish(cls.id, 'roster', { removed: st.id }); db.save();
  return { removed: true };
});

// ---------- Student: join ----------
api.post('/join', {
  summary: 'Student joins with a class code. Returns a student token (12h).', auth: 'none', status: 201, rate: { capacity: 20, perMinute: 20 },
  body: s.object({ code: s.string({ min: 4, max: 12, pattern: /^[A-Za-z0-9]+$/ }), name: s.string({ min: 1, max: 40 }) }),
}, (req) => {
  const state = db.get();
  const cls = state.classes.find(c => c.joinCode === req.valid.body.code.toUpperCase());
  if (!cls) throw notFound('Invalid join code');
  const name = req.valid.body.name.replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim();
  if (!name) throw badRequest('Name contains only unsupported characters');
  if (pulse.totalStudents(state, cls) >= config.limits.classCapacity) throw conflict('This class is full');
  const student = { id: db.id('stu'), name, classId: cls.id, joinedAt: new Date().toISOString() };
  state.students.push(student); db.save();
  hub.publish(cls.id, 'roster', { joined: { id: student.id, name } });
  return created({ student: { id: student.id, name }, class: { id: cls.id, name: cls.name }, ...issue('student', student.id, { cid: cls.id }) });
});

// ---------- Shared ----------
api.get('/:classId/status', { summary: 'Live class status strip', auth: 'any' }, (req) => {
  const { state, cls } = classFor(req);
  return { id: cls.id, name: cls.name, students: pulse.totalStudents(state, cls), active: pulse.activeCount(state, cls), simulatedCohort: !!cls.simulated, concepts: CONCEPTS, steps: STEPS };
});

api.get('/:classId/assignments', { summary: 'Assigned fix labs', auth: 'any' }, (req) => {
  const { state, cls } = classFor(req);
  return { assignments: state.assignments.filter(a => a.classId === cls.id) };
});

// ---------- Student: activity ----------
api.post('/:classId/events', {
  summary: 'Log learning activity. stuck/success need concept+step. Supports Idempotency-Key. Updates heatmap, mastery and live stream.',
  auth: 'student', status: 201, idempotent: true, rate: { capacity: 120, perMinute: 120, perUser: true },
  body: s.object({ type: s.enumOf(EVENT_TYPES), concept: CONCEPT.opt(), step: STEP.opt(), payload: s.json({ maxBytes: 512, maxDepth: 2 }).opt() }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { type, concept, step, payload } = req.valid.body;
  if ((type === 'stuck' || type === 'success') && (!concept || !step)) throw badRequest(`${type} events require concept and step`);
  if (type === 'retest' && !concept) throw badRequest('retest events require concept');
  const st = studentOf(state, req.user.id);
  const v = payload && Number.isFinite(payload.value) ? Math.round(payload.value * 100) / 100 : null;
  const msg = {
    stuck: `${st.name} is stuck on ${concept}, ${step}`, success: `${st.name} finished ${step} on ${concept}`,
    gravity_change: `${st.name} changed gravity${v !== null ? ` to ${v}x` : ''}`, orbit_launch: `${st.name} launched the orbit lab${v !== null ? ` at ${v}x` : ''}`,
    retest: `${st.name} retested ${concept}`, lab_open: `${st.name} opened a lab`,
  }[type];
  const e = recordEvent(state, cls, st, type, { concept, step, payload: payload || null, message: msg });
  let mastery = null;
  if (type === 'stuck' || type === 'success') mastery = pulse.applyProgress(state, cls, st.id, concept, step, type === 'success');
  else if (type === 'retest' && payload && typeof payload.correct === 'boolean') mastery = pulse.applyProgress(state, cls, st.id, concept, 'Retest', payload.correct);
  if ((type === 'retest' && payload && typeof payload.correct === 'boolean')) reviewCard(state, cls.id, st.id, concept, payload.correct);
  else if ((type === 'stuck' || type === 'success') && step === 'Retest') reviewCard(state, cls.id, st.id, concept, type === 'success');
  if (type === 'stuck') checkSpike(state, cls, concept, step);
  db.save();
  const cell = concept && step ? pulse.cells(state, cls).find(c => c.concept === concept && c.step === step) : null;
  hub.publish(cls.id, 'activity', { event: publicEvent(e), cell });
  return created({ event: publicEvent(e), masteryProbability: mastery === null ? null : Math.round(mastery * 1000) / 1000 });
});

api.post('/:classId/predictions', {
  summary: 'Submit the Predict-step answer for a world (one per student per world). A wrong answer marks the student stuck at Predict.',
  auth: 'student', status: 201, idempotent: true, rate: { capacity: 30, perMinute: 30, perUser: true },
  body: s.object({ worldId: s.string({ min: 1, max: 40 }), answer: s.string({ min: 1, max: 20 }) }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { worldId, answer } = req.valid.body;
  const world = worldOf(worldId);
  if (!world || !world.prediction) throw notFound('World has no prediction question');
  if (!world.prediction.options.includes(answer)) throw badRequest(`answer must be one of: ${world.prediction.options.join(', ')}`);
  if (state.predictions.some(p => p.classId === cls.id && p.studentId === req.user.id && p.worldId === worldId)) throw conflict('You already answered this prediction');
  const correct = answer === world.prediction.correct;
  const st = studentOf(state, req.user.id);
  const p = { id: db.id('prd'), classId: cls.id, studentId: st.id, worldId, answer, correct, at: new Date().toISOString() };
  state.predictions.push(p);
  pulse.applyProgress(state, cls, st.id, world.concept, 'Predict', correct);
  if (!correct) checkSpike(state, cls, world.concept, 'Predict');
  const e = recordEvent(state, cls, st, correct ? 'success' : 'stuck', { concept: world.concept, step: 'Predict', payload: { worldId, answer }, message: `${st.name} predicted: ${answer} (${correct ? 'correct' : 'wrong'})` });
  db.save();
  hub.publish(cls.id, 'activity', { event: publicEvent(e), cell: pulse.cells(state, cls).find(c => c.concept === world.concept && c.step === 'Predict') });
  return created({ correct, correctAnswer: world.prediction.correct, concept: world.concept });
});

api.post('/:classId/explanations', {
  summary: 'Explain-step: local NLP (TF-IDF cosine) matches the free-text explanation to known misconceptions and correct ideas.',
  auth: 'student', status: 201, rate: { capacity: 20, perMinute: 20, perUser: true },
  body: s.object({ concept: CONCEPT, text: s.string({ min: 5, max: 600, multiline: true }) }),
}, (req) => {
  const { state, cls } = classFor(req);
  const { concept, text } = req.valid.body;
  const result = analyse(concept, text);
  const st = studentOf(state, req.user.id);
  let mastery = null;
  if (result.verdict !== 'unclear') {
    mastery = pulse.applyProgress(state, cls, st.id, concept, 'Explain', result.verdict === 'correct');
    const e = recordEvent(state, cls, st, 'explanation', { concept, step: 'Explain', payload: { verdict: result.verdict, matched: result.matched, text: text.slice(0, 200) }, message: `${st.name} explained ${concept}: ${result.verdict}` });
    db.save();
    hub.publish(cls.id, 'activity', { event: publicEvent(e), cell: pulse.cells(state, cls).find(c => c.concept === concept && c.step === 'Explain') });
  }
  return created({ concept, ...result, masteryProbability: mastery === null ? null : Math.round(mastery * 1000) / 1000 });
});

api.get('/:classId/students/me/mastery', { summary: 'My mastery per concept (Bayesian Knowledge Tracing)', auth: 'student' }, (req) => {
  const { state, cls } = classFor(req);
  return { mastery: pulse.mastery(state, cls.id, req.user.id) };
});

api.get('/:classId/students/me/next', { summary: 'Adaptive recommendation: which lab to do next and why', auth: 'student' }, (req) => {
  const { state, cls } = classFor(req);
  return pulse.recommend(state, cls, req.user.id);
});

api.get('/:classId/students/:studentId/mastery', { summary: 'A student\'s mastery (teacher)', auth: 'teacher' }, (req) => {
  const { state, cls } = classFor(req);
  const st = studentOf(state, req.params.studentId);
  if (!st || st.classId !== cls.id) throw notFound('Student not found');
  return { student: { id: st.id, name: st.name }, mastery: pulse.mastery(state, cls.id, st.id), next: pulse.recommend(state, cls, st.id) };
});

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

// ---------- Teacher: live stream (SSE) ----------
api.post('/:classId/stream-ticket', { summary: 'Get a single-use 60s ticket for the SSE stream (EventSource cannot send headers)', auth: 'teacher', rate: { capacity: 30, perMinute: 30, perUser: true } }, (req) => {
  const { cls } = classFor(req);
  const ticket = crypto.randomBytes(24).toString('base64url');
  tickets.set(ticket, { userId: req.user.id, classId: cls.id, exp: Date.now() + 60000 });
  return { ticket, expiresInSec: 60, url: `/api/classes/${cls.id}/stream?ticket=${ticket}` };
});

api.get('/:classId/stream', {
  summary: 'Server-Sent Events: live activity, roster and assignment updates. Supports Last-Event-ID replay.', auth: 'none', rate: { capacity: 30, perMinute: 30 },
  query: s.object({ ticket: s.string({ min: 20, max: 80, pattern: /^[A-Za-z0-9_-]+$/ }) }),
}, (req, res) => {
  const t = tickets.get(req.valid.query.ticket);
  tickets.delete(req.valid.query.ticket); // single use
  if (!t || t.exp < Date.now() || t.classId !== req.params.classId) throw unauthorized('Invalid or expired stream ticket');
  if (!db.get().classes.some(c => c.id === t.classId)) throw notFound('Class not found');
  if (!hub.subscribe(t.classId, req, res)) throw unavailable('Live stream capacity reached for this class');
});

module.exports = api.router;
