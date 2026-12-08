'use strict';
// Teacher class and roster management.
const crypto = require('crypto');
const db = require('../../store/db');
const config = require('../../config');
const hub = require('../../lib/hub');
const { created } = require('../../lib/router');
const { s } = require('../../lib/schema');
const pulse = require('../../domain/pulse');
const { notFound, conflict } = require('../../lib/errors');
const { api, classFor, studentOf, classSummary } = require('./shared');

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
