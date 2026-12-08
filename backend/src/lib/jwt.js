'use strict';
// Minimal HS256 JWT using node:crypto. Rejects alg=none/other algs, checks exp/nbf, constant-time signature compare.
const crypto = require('crypto');
const b64u = (v) => Buffer.from(v).toString('base64url');

class TokenError extends Error {
  constructor(reason) { super(`Invalid token: ${reason}`); this.reason = reason; }
}

function sign(payload, secret, { expiresInSec }) {
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSec, jti: crypto.randomBytes(9).toString('base64url') };
  const data = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64u(JSON.stringify(body))}`;
  return `${data}.${crypto.createHmac('sha256', secret).update(data).digest('base64url')}`;
}

function verify(token, secret, now = Math.floor(Date.now() / 1000)) {
  if (typeof token !== 'string' || token.length > 2048) throw new TokenError('malformed');
  const parts = token.split('.');
  if (parts.length !== 3) throw new TokenError('malformed');
  let header, payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch { throw new TokenError('malformed'); }
  if (!header || header.alg !== 'HS256') throw new TokenError('unsupported algorithm');
  const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const given = Buffer.from(parts[2], 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new TokenError('bad signature');
  if (!payload || typeof payload !== 'object') throw new TokenError('malformed');
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new TokenError('expired');
  if (typeof payload.nbf === 'number' && payload.nbf > now) throw new TokenError('not yet valid');
  return payload;
}

module.exports = { sign, verify, TokenError };
