'use strict';
process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const chem = require('../src/domain/chem');
const jwt = require('../src/lib/jwt');
const text = require('../src/domain/textmatch');
const { sniffImage } = require('../src/lib/imageSniff');
const { s, parse } = require('../src/lib/schema');
const { HttpError } = require('../src/lib/errors');
const vision = require('../src/domain/vision');
const { balance } = chem;

const rng = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ri = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const junkString = (r) => { const bank = ['', ' ', '\u0000', 'A'.repeat(500), '<script>alert(1)</script>', "'; DROP TABLE x;--", '../../etc/passwd', '😀'.repeat(40), '\u202Eevil', 'H2O', '->', '+', '(((', ')))', '1e999', '__proto__', 'Na', 'ñandú', '\n\r\t']; if (r() < 0.6) return bank[ri(r, 0, bank.length - 1)]; let o = ''; for (let i = ri(r, 0, 60); i > 0; i--) o += String.fromCharCode(ri(r, 0, 0x2fff)); return o; };

test('property: formula parser only ever throws a 422 HttpError, never crashes', () => {
  const r = rng(1);
  for (let i = 0; i < 3000; i++) {
    const f = junkString(r);
    try { const c = chem.parseFormula(f); assert.ok(Object.values(c).every(n => Number.isInteger(n) && n > 0)); }
    catch (e) { assert.ok(e instanceof HttpError && e.status === 422, `unexpected error for ${JSON.stringify(f)}: ${e.message}`); }
  }
});

test('property: random reactions built by construction balance exactly or fail cleanly (300 cases)', () => {
  const r = rng(2024), EL = ['C', 'H', 'O', 'N', 'S'];
  const fmt = (m) => EL.filter(e => m[e]).map(e => e + (m[e] > 1 ? m[e] : '')).join('');
  let balanced = 0, rejected = 0;
  for (let i = 0; i < 300; i++) {
    const els = EL.slice(0, ri(r, 2, 4));
    const reacts = [0, 1].map(() => Object.fromEntries(els.map(e => [e, ri(r, 0, 5)])));
    const co = [ri(r, 1, 4), ri(r, 1, 4)];
    const total = Object.fromEntries(els.map(e => [e, reacts[0][e] * co[0] + reacts[1][e] * co[1]]));
    const p1 = {}, p2 = {}; for (const e of els) { const a = ri(r, 0, total[e]); p1[e] = a; p2[e] = total[e] - a; }
    const species = [reacts[0], reacts[1], p1, p2];
    if (species.some(m => !Object.values(m).some(v => v > 0))) continue;
    const eq = `${fmt(reacts[0])} + ${fmt(reacts[1])} -> ${fmt(p1)} + ${fmt(p2)}`;
    try {
      const out = balance(eq);
      // independent re-verification from the printed string
      const side = (str) => str.split(' + ').map(t => { const m = /^(\d*)(.*)$/.exec(t); return [Number(m[1] || 1), chem.parseFormula(m[2])]; });
      const [lhs, rhs] = out.balanced.split(' -> ').map(side);
      const sum = (arr) => arr.reduce((a, [n, f]) => { for (const [k, v] of Object.entries(f)) a[k] = (a[k] || 0) + n * v; return a; }, {});
      assert.deepEqual(sum(lhs), sum(rhs), eq); balanced++;
    } catch (e) { assert.ok(e instanceof HttpError && e.status === 422, `${eq}: ${e.message}`); rejected++; }
  }
  assert.ok(balanced > 50, `only ${balanced} balanced, ${rejected} rejected`);
});

test('property: balancing is invariant to species order', () => {
  const a = balance('C3H8 + O2 -> CO2 + H2O'), b = balance('O2 + C3H8 -> H2O + CO2');
  const m = (o) => Object.fromEntries([...o.reactants, ...o.products].map(x => [x.formula, x.coefficient]));
  assert.deepEqual(m(a), m(b));
});

test('property: jwt.verify, sniffImage, textmatch and vision never throw unexpected errors on junk', () => {
  const r = rng(7), secret = 'k'.repeat(40);
  for (let i = 0; i < 1500; i++) {
    try { jwt.verify(junkString(r), secret); assert.fail('accepted junk'); } catch (e) { assert.ok(e instanceof jwt.TokenError || e.name === 'AssertionError' === false, e.message); assert.ok(e instanceof jwt.TokenError); }
    const buf = Buffer.alloc(ri(r, 0, 80)); for (let j = 0; j < buf.length; j++) buf[j] = ri(r, 0, 255);
    sniffImage(buf);                                                       // must simply return null or a result
    const v = text.analyse('Gravity ignores mass', junkString(r)); assert.ok(['correct', 'misconception', 'unclear'].includes(v.verdict));
  }
  for (let i = 0; i < 40; i++) {
    const buf = Buffer.alloc(ri(r, 12, 400)); for (let j = 0; j < buf.length; j++) buf[j] = ri(r, 0, 255);
    const out = vision.analyse(buf, { mime: 'image/png', width: 100, height: 100 }); assert.ok(['ok', 'failed'].includes(out.status));
  }
});

test('property: schema parser output is always clean (no control chars, no forbidden keys, bounded)', () => {
  const r = rng(99), sch = s.object({ a: s.string({ max: 50 }).opt(), n: s.number({ min: -5, max: 5 }).opt(), j: s.json({ maxBytes: 200 }).opt() });
  for (let i = 0; i < 2000; i++) {
    const val = { a: r() < 0.5 ? junkString(r) : undefined, n: r() < 0.5 ? [ri(r, -9, 9), 'x', null, 1e308, -0][ri(r, 0, 4)] : undefined, j: r() < 0.3 ? { [junkString(r)]: junkString(r) } : undefined };
    try {
      const out = parse(sch, JSON.parse(JSON.stringify(val)));
      // eslint-disable-next-line no-control-regex
      if (out.a !== undefined) { assert.ok(out.a.length <= 50); assert.equal(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(out.a), false); }
      if (out.n !== undefined) assert.ok(out.n >= -5 && out.n <= 5);
      assert.equal(Object.prototype.hasOwnProperty.call(out, '__proto__'), false);
    } catch (e) { assert.ok(e instanceof HttpError && e.status === 400, e.message); }
  }
});
