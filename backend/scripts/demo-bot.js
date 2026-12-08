#!/usr/bin/env node
'use strict';
// Simulated classroom: joins N students through the REAL public API and keeps generating realistic activity,
// so the live Class Pulse dashboard moves during a demo.   Usage: npm run demo   (API must be running)
//   BASE=http://localhost:4000 CODE=KNW6X2P STUDENTS=14 INTERVAL_MS=900 npm run demo
const NAMES = ['Aarav', 'Meera', 'Kabir', 'Ishita', 'Rohan', 'Ananya', 'Vihaan', 'Diya', 'Arjun', 'Saanvi', 'Neha', 'Dev', 'Tara', 'Zoya', 'Kian', 'Riya'];
const CONCEPTS = ['Gravity ignores mass', 'Orbital speed', 'Projectile angle', 'Pendulum period', 'Binary search steps', 'Neutralisation'];
const STEPS = ['Predict', 'Run', 'Change', 'Explain', 'Transfer', 'Retest'];
const PREDICT = [['gravity-drop', ['heavy', 'heavy', 'same', 'light']], ['orbit-lab', ['ellipse', 'circle', 'escape']], ['pendulum', ['same', 'longer', 'shorter']]];
const EXPLAIN = [
  ['Gravity ignores mass', 'Heavier things have more gravity pulling on them so they land first'],
  ['Gravity ignores mass', 'Without air every object falls with the same acceleration so they land together'],
  ['Pendulum period', 'A heavier bob swings faster'],
  ['Pendulum period', 'The period depends on the string length and gravity, not on the mass of the bob'],
  ['Orbital speed', 'A planet needs fuel to keep moving otherwise it slows down'],
];
const mulberry = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function runBot({ base = 'http://localhost:4000', code = 'KNW6X2P', classId = 'PHY-11B', students = 12, ticks = Infinity, intervalMs = 900, seed = 7, log = () => {} } = {}) {
  const rand = mulberry(seed), pick = (a) => a[Math.floor(rand() * a.length)];
  const stats = { joined: 0, events: 0, predictions: 0, explanations: 0, throttled: 0, errors: 0 };
  const call = async (path, token, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    if (res.status === 429) { stats.throttled++; await sleep(1000); }
    else if (res.status >= 500) stats.errors++;
    return res;
  };
  const roster = [];
  for (let i = 0; i < students; i++) {
    const r = await call('/api/classes/join', null, { code, name: `${NAMES[i % NAMES.length]}${i >= NAMES.length ? ' ' + (Math.floor(i / NAMES.length) + 1) : ''}` });
    if (r.status === 201) { const j = await r.json(); roster.push({ token: j.token, predicted: new Set() }); stats.joined++; }
  }
  if (!roster.length) throw new Error('No students could join (check BASE and CODE)');
  for (let t = 0; t < ticks; t++) {
    const st = pick(roster), x = rand();
    let r;
    if (x < 0.34) { const hot = rand() < 0.45; r = await call(`/api/classes/${classId}/events`, st.token, { type: 'stuck', concept: hot ? 'Orbital speed' : pick(CONCEPTS), step: hot ? 'Change' : pick(STEPS) }); }
    else if (x < 0.56) r = await call(`/api/classes/${classId}/events`, st.token, { type: 'success', concept: pick(CONCEPTS), step: pick(STEPS) });
    else if (x < 0.70) r = await call(`/api/classes/${classId}/events`, st.token, { type: 'gravity_change', payload: { value: pick([0.5, 1, 1.6, 2.4, 9.8]) } });
    else if (x < 0.78) r = await call(`/api/classes/${classId}/events`, st.token, { type: 'orbit_launch', payload: { value: pick([0.6, 0.85, 1, 1.2, 1.5]) } });
    else if (x < 0.90) { const [world, answers] = pick(PREDICT); if (!st.predicted.has(world)) { st.predicted.add(world); r = await call(`/api/classes/${classId}/predictions`, st.token, { worldId: world, answer: pick(answers) }); stats.predictions++; } }
    else { const [concept, text] = pick(EXPLAIN); r = await call(`/api/classes/${classId}/explanations`, st.token, { concept, text }); stats.explanations++; }
    if (r && r.status < 300) stats.events++;
    if (t % 10 === 0) log(`tick ${t}: ${JSON.stringify(stats)}`);
    if (intervalMs) await sleep(intervalMs);
  }
  return stats;
}

module.exports = { runBot };
if (require.main === module) {
  const env = process.env;
  console.log(`KNOWSCAPE demo bot -> ${env.BASE || 'http://localhost:4000'} (Ctrl+C to stop)`);
  runBot({ base: env.BASE, code: env.CODE, classId: env.CLASS_ID, students: Number(env.STUDENTS) || 12, intervalMs: Number(env.INTERVAL_MS) || 900, log: console.log }).catch(e => { console.error(e.message); process.exit(1); });
}
