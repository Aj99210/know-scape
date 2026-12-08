'use strict';
const config = require('../config');
const jwt = require('../lib/jwt');
const db = require('../store/db');
const { unauthorized, forbidden } = require('../lib/errors');

const TTL = { teacher: 8 * 3600, student: 12 * 3600 };

function issue(role, sub, extra = {}) {
  const token = jwt.sign({ sub, role, ...extra }, config.jwtSecret, { expiresInSec: TTL[role] });
  return { token, expiresInSec: TTL[role] };
}

function purgeRevoked(state) {
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of Object.entries(state.revoked)) if (exp <= now) delete state.revoked[jti];
}

function authenticate(req) {
  const header = req.get('authorization') || '';
  const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header);
  if (!m) throw unauthorized('Missing or malformed Authorization header');
  let claims;
  try { claims = jwt.verify(m[1], config.jwtSecret); }
  catch (e) { throw unauthorized(e.message); }
  const state = db.get();
  if (state.revoked[claims.jti]) throw unauthorized('Token has been revoked');
  // The account must still exist (teacher deleted / class removed / student removed => token dies immediately).
  if (claims.role === 'teacher' && !state.teachers.some(t => t.id === claims.sub)) throw unauthorized('Account no longer exists');
  if (claims.role === 'student' && !state.students.some(x => x.id === claims.sub)) throw unauthorized('Account no longer exists');
  return { id: claims.sub, role: claims.role, cid: claims.cid, jti: claims.jti, exp: claims.exp };
}

// kind: 'teacher' | 'student' | 'any'
const requireAuth = (kind) => (req, res, next) => {
  try {
    const user = authenticate(req);
    if (kind !== 'any' && user.role !== kind) throw forbidden(`This endpoint requires the ${kind} role`);
    req.user = user;
    next();
  } catch (e) {
    if (e.status === 401) res.set('WWW-Authenticate', 'Bearer realm="knowscape"');
    next(e);
  }
};

module.exports = { issue, requireAuth, purgeRevoked };
