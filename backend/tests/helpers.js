'use strict';
const crypto = require('crypto');
// Every secret used by the tests is random per run: nothing credential-like is committed.
const PW = crypto.randomBytes(14).toString('base64url');
process.env.NODE_ENV = 'test';
process.env.DB_FILE = ':memory:';
process.env.TEACHER_PASSWORD = PW;
process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');

const db = require('../src/store/db');
const { createApp } = require('../src/app');

async function start() {
  await db.init();
  const app = createApp();
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, token, headers = {}, raw } = {}) => {
    const h = { ...headers };
    if (token) h.authorization = `Bearer ${token}`;
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) { h['content-type'] = h['content-type'] || 'application/json'; payload = typeof body === 'string' ? body : JSON.stringify(body); }
    const res = await fetch(base + path, { method, headers: h, body: payload });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = null; }
    return { status: res.status, headers: res.headers, body: json, text };
  };
  const login = async () => (await call('POST', '/api/auth/login', { body: { email: 'teacher@knowscape.dev', password: PW } })).body.token;
  const join = async (name = 'Tester', code = 'KNW6X2P') => { const r = await call('POST', '/api/classes/join', { body: { code, name } }); return r.body; };
  return { base, call, login, join, close: () => new Promise(r => { server.closeAllConnections && server.closeAllConnections(); server.close(r); }) };
}

// Minimal valid PNG header (enough for dimension sniffing).
function png(w, h) {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
module.exports = { start, png, PW };
