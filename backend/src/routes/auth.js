'use strict';
const db = require('../store/db');
const config = require('../config');
const password = require('../lib/password');
const { createRouter, created } = require('../lib/router');
const { s } = require('../lib/schema');
const { issue } = require('../middleware/auth');
const { unauthorized, tooMany, conflict } = require('../lib/errors');

const api = createRouter('/api/auth', 'Auth');
const EMAIL = s.string({ max: 254, lower: true, pattern: /^[^\s@]{1,64}@[^\s@]{1,189}$/, format: 'email' });
const fails = new Map(); // "ip|email" -> {n, until}
const LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;
let dummyHash;

api.post('/register', {
  summary: 'Create a teacher account', auth: 'none', status: 201, rate: { capacity: config.isTest ? 100 : 5, perMinute: config.isTest ? 100 : 5 },
  body: s.object({ email: EMAIL, password: s.string({ min: 10, max: 200 }), name: s.string({ min: 1, max: 60 }) }),
}, async (req) => {
  const state = db.get();
  const { email, password: pw, name } = req.valid.body;
  if (state.teachers.length >= 1000) throw conflict('Registration is closed');
  if (state.teachers.some(t => t.email === email)) throw conflict('An account with this email already exists');
  const teacher = { id: db.id('tch'), email, name, passwordHash: await password.hash(pw), createdAt: new Date().toISOString() };
  state.teachers.push(teacher); db.save();
  return created({ teacher: { id: teacher.id, email, name }, ...issue('teacher', teacher.id) });
});

api.post('/login', {
  summary: 'Teacher login. Returns a bearer token (8h). Locks out after 5 failures for 15 minutes.', auth: 'none', rate: { capacity: 10, perMinute: 10 },
  body: s.object({ email: EMAIL, password: s.string({ min: 1, max: 200 }) }),
}, async (req) => {
  const { email, password: pw } = req.valid.body;
  const key = `${req.ip}|${email}`, now = Date.now();
  const f = fails.get(key);
  if (f && f.until > now) throw tooMany('Too many failed attempts. Try again later.', { retryAfterSec: Math.ceil((f.until - now) / 1000) });
  const teacher = db.get().teachers.find(t => t.email === email);
  // Always run one scrypt verification so response time does not reveal whether the account exists.
  dummyHash = dummyHash || await password.hash('knowscape-dummy');
  const ok = await password.verify(pw, teacher ? teacher.passwordHash : dummyHash);
  if (!teacher || !ok) {
    const n = ((f && f.until <= now ? 0 : f && f.n) || 0) + 1;
    fails.set(key, { n, until: n >= LOCK_AFTER ? now + LOCK_MS : 0 });
    if (fails.size > 10000) fails.clear();
    throw unauthorized('Invalid email or password');
  }
  fails.delete(key);
  return { teacher: { id: teacher.id, email: teacher.email, name: teacher.name }, ...issue('teacher', teacher.id) };
});

api.get('/me', { summary: 'Who am I (teacher or student)', auth: 'any' }, (req) => {
  const state = db.get();
  if (req.user.role === 'teacher') {
    const t = state.teachers.find(x => x.id === req.user.id);
    return { role: 'teacher', id: t.id, email: t.email, name: t.name, expiresAt: new Date(req.user.exp * 1000).toISOString() };
  }
  const st = state.students.find(x => x.id === req.user.id);
  return { role: 'student', id: st.id, name: st.name, classId: st.classId, expiresAt: new Date(req.user.exp * 1000).toISOString() };
});

api.post('/logout', { summary: 'Revoke the current token', auth: 'any' }, (req) => {
  db.get().revoked[req.user.jti] = req.user.exp; db.save();
  return { revoked: true };
});

module.exports = api.router;
