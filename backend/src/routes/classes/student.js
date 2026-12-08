'use strict';
// Joining, learning signals and student progress.
const db = require('../../store/db');
const config = require('../../config');
const hub = require('../../lib/hub');
const { created } = require('../../lib/router');
const { s } = require('../../lib/schema');
const { issue } = require('../../middleware/auth');
const pulse = require('../../domain/pulse');
const { analyse } = require('../../domain/textmatch');
const { CONCEPTS, STEPS } = require('../../store/seed');
const { notFound, conflict, badRequest } = require('../../lib/errors');
const { api, CONCEPT, EVENT_TYPES, classFor, studentOf, worldOf, recordEvent, publicEvent, reviewCard, checkSpike, STEP } = require('./shared');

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
