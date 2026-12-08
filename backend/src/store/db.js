'use strict';
// JSON-file persistence with: debounced atomic writes, .bak rotation, corruption quarantine, schema migrations,
// and synchronous flush on shutdown. Node is single-threaded, so each request handler is already atomic.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const log = require('../lib/logger');
const password = require('../lib/password');
const { baselineStuck } = require('./seed');

const SCHEMA_VERSION = 4;
const MEMORY = () => config.dbFile === ':memory:';
let state = null;
let timer = null;
let freshlySeeded = false;

const MIGRATIONS = {
  // v1 -> v2: add idempotent counters + revoked token list
  1: (s) => { s.revoked = s.revoked || {}; s.seq = s.seq || 0; return s; },
  // v2 -> v3: vocabulary learned from teacher corrections of figure types
  2: (s) => { s.learned = s.learned || {}; return s; },
  // v3 -> v4: spaced-repetition cards and anomaly alerts
  3: (s) => { s.reviews = s.reviews || {}; s.alerts = s.alerts || []; return s; },
};
function migrate(s) {
  let v = s.schemaVersion || 1;
  while (v < SCHEMA_VERSION) { s = MIGRATIONS[v](s); v += 1; s.schemaVersion = v; }
  return s;
}

async function seed() {
  const teacherId = 'tch_seed';
  return {
    schemaVersion: SCHEMA_VERSION,
    seq: 0,
    learned: {},                     // type -> token -> count (from teacher corrections)
    reviews: {},                     // class -> student -> concept -> SM-2 card
    alerts: [],                      // detected activity spikes
    revoked: {},                     // jti -> exp (unix s)
    teachers: [{ id: teacherId, email: config.teacher.email, name: config.teacher.name, passwordHash: await password.hash(config.teacher.password), createdAt: new Date().toISOString() }],
    classes: [{
      id: 'PHY-11B', name: 'Physics 11-B', ownerId: teacherId, joinCode: 'KNW6X2P', createdAt: new Date().toISOString(),
      simulated: { students: 42, active: 31, baselineStuck: baselineStuck(), predictions: { 'gravity-drop': { heavy: 26, same: 10, light: 6 } } },
    }],
    students: [], events: [], stuck: {}, mastery: {}, predictions: [], assignments: [], figures: [],
  };
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

async function init() {
  if (state) return state;
  if (!MEMORY()) {
    for (const file of [config.dbFile, `${config.dbFile}.bak`]) {
      if (!fs.existsSync(file)) continue;
      try { state = migrate(readJson(file)); if (file.endsWith('.bak')) log.warn('Recovered state from backup', { file }); return state; }
      catch (e) {
        const q = `${file}.corrupt-${Date.now()}`;
        try { fs.renameSync(file, q); } catch { /* ignore */ }
        log.error('Corrupt state file quarantined', { file, quarantined: q, error: e.message });
      }
    }
  }
  state = await seed();
  freshlySeeded = true;
  flush();
  return state;
}

function get() { if (!state) throw new Error('Store not initialised'); return state; }

function save() {
  if (MEMORY()) return;
  if (timer) return;
  timer = setTimeout(() => { timer = null; flush(); }, 150);
  timer.unref();
}

function flush() {
  if (MEMORY() || !state) return;
  if (timer) { clearTimeout(timer); timer = null; }
  try {
    fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
    const tmp = `${config.dbFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    if (fs.existsSync(config.dbFile)) fs.copyFileSync(config.dbFile, `${config.dbFile}.bak`);
    fs.renameSync(tmp, config.dbFile);
  } catch (e) { log.error('Failed to persist state', { error: e.message }); }
}

const nextSeq = () => { state.seq += 1; return state.seq; };
const id = (prefix) => `${prefix}_${crypto.randomBytes(7).toString('hex')}`;
async function reset() { state = null; return init(); }

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L lookalikes
function newJoinCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(7);
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    if (!state.classes.some(c => c.joinCode === code)) return code;
  }
  throw new Error('Could not generate a unique join code');
}

module.exports = { wasSeeded: () => freshlySeeded, init, get, save, flush, nextSeq, id, reset, newJoinCode, SCHEMA_VERSION };
