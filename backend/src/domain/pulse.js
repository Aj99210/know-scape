'use strict';
const { CONCEPTS, STEPS, WORLDS } = require('../store/seed');
const bkt = require('./bkt');
const graph = require('./graph');

const key = (concept, step) => `${concept}|${step}`;
const realStudents = (state, cid) => state.students.filter(s => s.classId === cid);
const totalStudents = (state, cls) => ((cls.simulated && cls.simulated.students) || 0) + realStudents(state, cls.id).length;
const stuckSet = (state, cid, k) => (state.stuck[cid] && state.stuck[cid][k]) || {};

function cells(state, cls) {
  const total = totalStudents(state, cls);
  const base = (cls.simulated && cls.simulated.baselineStuck) || {};
  const out = [];
  for (const concept of CONCEPTS) for (const step of STEPS) {
    const k = key(concept, step);
    const stuckStudents = Math.min(total, (base[k] || 0) + Object.keys(stuckSet(state, cls.id, k)).length);
    out.push({ concept, step, stuckStudents, percent: total ? Math.round((stuckStudents / total) * 100) : 0 });
  }
  return out;
}

function activeCount(state, cls, windowMs = 10 * 60 * 1000) {
  const since = Date.now() - windowMs, ids = new Set();
  for (let i = state.events.length - 1; i >= 0 && Date.parse(state.events[i].at) > since; i--) if (state.events[i].classId === cls.id) ids.add(state.events[i].studentId);
  return ids.size + ((cls.simulated && cls.simulated.active) || 0);
}

function mastery(state, cid, sid) {
  const m = (state.mastery[cid] && state.mastery[cid][sid]) || {};
  return CONCEPTS.map(concept => { const p = m[concept] ?? bkt.INITIAL; return { concept, probability: Math.round(p * 1000) / 1000, level: bkt.label(p) }; });
}

// Single place where a student's progress signal mutates state (stuck sets + BKT).
function applyProgress(state, cls, studentId, concept, step, ok) {
  state.mastery[cls.id] = state.mastery[cls.id] || {};
  const m = (state.mastery[cls.id][studentId] = state.mastery[cls.id][studentId] || {});
  m[concept] = bkt.update(m[concept] ?? bkt.INITIAL, ok);
  if (step) {
    const k = key(concept, step);
    state.stuck[cls.id] = state.stuck[cls.id] || {};
    const set = (state.stuck[cls.id][k] = state.stuck[cls.id][k] || {});
    if (ok) delete set[studentId]; else set[studentId] = 1;
  }
  return m[concept];
}

function recommend(state, cls, studentId) {
  const levels = mastery(state, cls.id, studentId);
  const prob = Object.fromEntries(levels.map(l => [l.concept, l.probability]));
  const stuckNow = new Set();
  for (const k of Object.keys(state.stuck[cls.id] || {})) if (state.stuck[cls.id][k][studentId]) stuckNow.add(k.split('|')[0]);
  const pool = levels.filter(l => l.level !== 'mastered');
  if (!pool.length) return { done: true, message: 'All concepts mastered. Try the transfer challenges in the Atlas.', mastery: levels };
  const stuckFirst = pool.filter(l => stuckNow.has(l.concept));
  let pick = (stuckFirst.length ? stuckFirst : pool).sort((a, b) => a.probability - b.probability)[0];
  let reason = stuckNow.has(pick.concept) ? 'You marked yourself stuck here, so we are revisiting it first.' : `Lowest mastery (${Math.round(pick.probability * 100)}%) among your concepts.`;
  // Root-cause analysis: if a prerequisite is still weak, fix the foundation first.
  const root = graph.rootCause(pick.concept, prob);
  if (root) { reason = `${pick.concept} builds on ${root}, which is still shaky (${Math.round(prob[root] * 100)}%). Start there.`; pick = levels.find(l => l.concept === root); }
  const world = WORLDS.find(w => w.concept === pick.concept);
  return { done: false, concept: pick.concept, world: { id: world.id, title: world.title, subject: world.subject }, reason, prerequisiteFix: !!root, mastery: levels };
}

module.exports = { cells, totalStudents, activeCount, mastery, applyProgress, recommend, key };
