'use strict';
// Router instance and helpers shared by the class route modules.
const db = require('../../store/db');
const hub = require('../../lib/hub');
const { createRouter } = require('../../lib/router');
const { s } = require('../../lib/schema');
const pulse = require('../../domain/pulse');
const srs = require('../../domain/srs');
const { autoCluster } = require('../../domain/cluster');
const { SpikeDetector } = require('../../domain/anomaly');
const { CONCEPTS, STEPS, WORLDS } = require('../../store/seed');
const { notFound } = require('../../lib/errors');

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

module.exports = { api, CONCEPT, EVENT_TYPES, detector, tickets, classFor, studentOf, worldOf, classSummary, recordEvent, publicEvent, reviewCard, checkSpike, groupsFor, csvCell, STEP };
