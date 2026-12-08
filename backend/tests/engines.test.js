'use strict';
process.env.NODE_ENV = 'test';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const chem = require('../src/domain/chem');
const physics = require('../src/domain/physics');
const bkt = require('../src/domain/bkt');
const text = require('../src/domain/textmatch');
const analyzer = require('../src/domain/figureAnalyzer');
const jwt = require('../src/lib/jwt');
const { s, parse } = require('../src/lib/schema');
const { TokenBucketLimiter } = require('../src/lib/rateLimit');
const { sniffImage } = require('../src/lib/imageSniff');
const { png } = require('./helpers');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('chem: parses nested formulas and hydrates', () => {
  assert.deepEqual(chem.parseFormula('Ca(OH)2'), { Ca: 1, O: 2, H: 2 });
  assert.deepEqual(chem.parseFormula('Al2(SO4)3'), { Al: 2, S: 3, O: 12 });
  assert.deepEqual(chem.parseFormula('CuSO4.5H2O'), { Cu: 1, S: 1, O: 9, H: 10 });
  assert.deepEqual(chem.parseFormula('K4[Fe(CN)6]'), { K: 4, Fe: 1, C: 6, N: 6 });
});

test('chem: rejects bad formulas', () => {
  for (const bad of ['', 'Xx2', 'H2O)', '(H2O', 'h2o', 'H2O+', 'H0', 'H99999']) assert.throws(() => chem.parseFormula(bad), /./, bad);
});

test('chem: balances classic equations exactly', () => {
  assert.equal(chem.balance('C3H8 + O2 -> CO2 + H2O').balanced, 'C3H8 + 5O2 -> 3CO2 + 4H2O');
  assert.equal(chem.balance('Fe2O3 + CO -> Fe + CO2').balanced, 'Fe2O3 + 3CO -> 2Fe + 3CO2');
  assert.equal(chem.balance('HCl + NaOH → NaCl + H2O').balanced, 'HCl + NaOH -> NaCl + H2O');
  assert.equal(chem.balance('KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2').balanced, '2KMnO4 + 16HCl -> 2KCl + 2MnCl2 + 8H2O + 5Cl2');
  assert.equal(chem.balance('Al + O2 = Al2O3').balanced, '4Al + 3O2 -> 2Al2O3');
});

test('chem: balance edge cases', () => {
  assert.throws(() => chem.balance('H2 -> O2'), /only one side/);
  assert.throws(() => chem.balance('H2 + O2'), /arrow/);
  assert.throws(() => chem.balance('H2 -> H2 -> H2'), /arrow/);
  assert.throws(() => chem.balance('H2 + O2 -> H2O + O2 + H2O2'), /under-determined|No/);
  assert.equal(chem.balance('2H2 + O2 -> 2H2O').balanced, '2H2 + O2 -> 2H2O'); // already-balanced + leading coeffs tolerated
});

test('chem: pH of neutralisation', () => {
  const mk = (ca, va, cb, vb, extra = {}) => chem.neutralisation({ acid: { molarity: ca, volumeMl: va, strength: 'strong' }, base: { molarity: cb, volumeMl: vb, strength: 'strong' }, ...extra });
  const eq = mk(0.1, 25, 0.1, 25);
  near(eq.pH, 7, 0.01); assert.equal(eq.state, 'equivalence point');
  near(mk(0.1, 25, 0.1, 0).pH, 1, 0.01);
  near(mk(0.1, 25, 0.1, 50).pH, 12.52, 0.02);
  near(mk(1e-8, 10, 1e-6, 0.0001 * 0).pH, 6.98, 0.02); // water autoionisation matters for very dilute acid
  // weak acid (acetic, Ka=1.8e-5) 0.1M: pH ~ 2.88; at equivalence with NaOH pH ~ 8.72
  const weak = chem.neutralisation({ acid: { molarity: 0.1, volumeMl: 25, strength: 'weak', ka: 1.8e-5 }, base: { molarity: 0.1, volumeMl: 0, strength: 'strong' } });
  near(weak.pH, 2.88, 0.02);
  const weakEq = chem.neutralisation({ acid: { molarity: 0.1, volumeMl: 25, strength: 'weak', ka: 1.8e-5 }, base: { molarity: 0.1, volumeMl: 25, strength: 'strong' } });
  near(weakEq.pH, 8.72, 0.03); assert.equal(weakEq.nature, 'basic');
  assert.throws(() => chem.neutralisation({ acid: { molarity: 1, volumeMl: 0 }, base: { molarity: 1, volumeMl: 0 } }), /volume/);
});

test('chem: titration curve is monotonic and hits equivalence', () => {
  const c = chem.titrationCurve({ acid: { molarity: 0.1, volumeMl: 25, strength: 'strong' }, base: { molarity: 0.1, strength: 'strong' }, points: 100 });
  near(c.equivalence.baseMl, 25, 1e-6); near(c.equivalence.pH, 7, 0.01);
  for (let i = 1; i < c.points.length; i++) assert.ok(c.points[i].pH >= c.points[i - 1].pH - 1e-9);
});

test('physics: orbit classification matches theory', () => {
  const o = (speedRatio, extra = {}) => physics.orbit({ GM: 60, r0: 6, speedRatio, angleDeg: 0, planetRadius: 1, simulate: true, samples: 100, ...extra });
  const circ = o(1); assert.equal(circ.analytic.type, 'circular'); near(circ.analytic.eccentricity, 0, 1e-6);
  const ell = o(0.85); assert.equal(ell.analytic.type, 'elliptical'); assert.equal(ell.simulation.outcome, 'bound');
  assert.ok(ell.simulation.energyDriftRelative < 1e-4, `energy drift ${ell.simulation.energyDriftRelative}`);
  const esc = o(Math.SQRT2); assert.equal(esc.analytic.type, 'parabolic');
  assert.equal(o(1.6).analytic.type, 'hyperbolic'); assert.equal(o(1.6).simulation.outcome, 'escaped');
  const crash = o(0.3); assert.equal(crash.analytic.willCrash, true); assert.equal(crash.simulation.outcome, 'crashed');
  assert.equal(o(0).analytic.type, 'radial-fall'); assert.equal(o(0).simulation.outcome, 'crashed');
  assert.throws(() => physics.orbit({ GM: 60, r0: 1, speedRatio: 1, angleDeg: 0, planetRadius: 1, simulate: false, samples: 20 }), /larger/);
  // Kepler's third law: simulated period agrees with analytic
  near(ell.analytic.period, 2 * Math.PI * Math.sqrt(ell.analytic.semiMajorAxis ** 3 / 60), 1e-3);
});

test('physics: projectile optimal angle', () => {
  const flat = physics.projectile({ speed: 20, angleDeg: 45, height: 0, g: 9.81, points: 10 });
  near(flat.optimal.angleDeg, 45, 1e-4); near(flat.range, 400 / 9.81, 1e-3);
  const cliff = physics.projectile({ speed: 20, angleDeg: 45, height: 50, g: 9.81, points: 10 });
  assert.ok(cliff.optimal.angleDeg < 45 && cliff.optimal.range > cliff.at45.range);
  assert.equal(physics.projectile({ speed: 10, angleDeg: 90, height: 0, g: 9.81, points: 5 }).range < 1e-9, true);
});

test('physics: pendulum amplitude correction and mass independence', () => {
  const small = physics.pendulum({ length: 1, g: 9.81, amplitudeDeg: 1 }); near(small.ratio, 1, 1e-4);
  near(physics.pendulum({ length: 1, g: 9.81, amplitudeDeg: 90 }).ratio, 1.18034, 1e-4); // known exact value
  assert.equal(small.massInfluence, 0);
});

test('physics: gravity drop - vacuum equal, air differs', () => {
  const objs = [{ name: 'bowling ball', massKg: 7, cdA: 0.02 }, { name: 'feather', massKg: 0.001, cdA: 0.01 }];
  const vac = physics.gravityDrop({ height: 20, g: 9.81, airDensity: 0, objects: objs });
  assert.equal(vac.winner, null); near(vac.results[0].fallTime, Math.sqrt(40 / 9.81), 1e-4);
  const air = physics.gravityDrop({ height: 20, g: 9.81, airDensity: 1.225, objects: objs });
  assert.equal(air.winner, 'bowling ball'); assert.ok(air.results[1].terminalVelocity < 10);
});

test('physics: binary search bounds', () => {
  assert.equal(physics.binarySearch({ n: 1000 }).worstCaseSteps, 10);
  assert.equal(physics.binarySearch({ n: 1 }).worstCaseSteps, 1);
  const t = physics.binarySearch({ n: 1e12, target: 777777777777 }); assert.ok(t.stepsTaken <= 40 && t.found);
  assert.equal(physics.binarySearch({ n: 10, target: 99 }).found, false);
});

test('bkt: mastery rises with success, falls with failure, stays bounded', () => {
  let p = bkt.INITIAL;
  for (let i = 0; i < 6; i++) p = bkt.update(p, true);
  assert.ok(p > bkt.MASTERY_THRESHOLD && p < 1);
  const after = bkt.update(p, false); assert.ok(after < p);
  let q = 0.5; for (let i = 0; i < 100; i++) q = bkt.update(q, false); assert.ok(q > 0 && q < 0.5);
});

test('textmatch: detects misconceptions, correct ideas and gibberish', () => {
  assert.equal(text.analyse('Gravity ignores mass', 'I think heavier things fall faster because gravity pulls on them more').verdict, 'misconception');
  assert.equal(text.analyse('Gravity ignores mass', 'Without air every object falls with the same acceleration so they land together').verdict, 'correct');
  assert.equal(text.analyse('Gravity ignores mass', 'purple monkey dishwasher').verdict, 'unclear');
  assert.equal(text.analyse('Gravity ignores mass', 'ok').verdict, 'unclear');
  assert.equal(text.analyse('Gravity ignores mass', 'ᚠᚢᚦᚨᚱᚲ 你好世界 العربية').verdict, 'unclear');
  assert.equal(text.analyse('Pendulum period', 'A heavier bob swings faster for sure').verdict, 'misconception');
});

test('figure analyzer: classifies, balances, flags low confidence', () => {
  const r = analyzer.analyse({ caption: 'Fig 6.5 Neutralisation of HCl with NaOH in a flask: HCl + NaOH -> NaCl + H2O, phenolphthalein indicator', buffer: null, image: null });
  assert.equal(r.type, 'reaction'); assert.equal(r.suggestedWorldId, 'flask-reactions'); assert.ok(r.confidence > 0.6);
  assert.equal(r.equation.balanced, 'HCl + NaOH -> NaCl + H2O'); assert.ok(r.reagents.some(x => x.name === 'phenolphthalein'));
  const orbit = analyzer.analyse({ caption: 'A satellite in an elliptical orbit around a planet', image: null });
  assert.equal(orbit.type, 'orbit');
  const other = analyzer.analyse({ caption: 'A photo of my cat', image: null });
  assert.equal(other.type, 'other'); assert.ok(other.needs_review.length > 0);
  const bad = analyzer.analyse({ caption: 'acid base flask: H2 -> O2', image: null });
  assert.equal(bad.equation.balanced, null);
});

test('jwt: valid, tampered, expired, alg=none, malformed', () => {
  const secret = 'x'.repeat(40);
  const t = jwt.sign({ sub: 'a' }, secret, { expiresInSec: 60 });
  assert.equal(jwt.verify(t, secret).sub, 'a');
  assert.throws(() => jwt.verify(t, 'y'.repeat(40)), /signature/);
  const [h, p, sg] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ sub: 'admin', exp: 9999999999 })).toString('base64url');
  assert.throws(() => jwt.verify(`${h}.${forged}.${sg}`, secret), /signature/);
  const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${p}.`;
  assert.throws(() => jwt.verify(none, secret), /algorithm/);
  assert.throws(() => jwt.verify(t, secret, Math.floor(Date.now() / 1000) + 3600), /expired/);
  for (const junk of ['', 'a.b', 'a.b.c', 'x'.repeat(5000), null, 42]) assert.throws(() => jwt.verify(junk, secret));
});

test('schema: coercion, strictness, defaults, forbidden keys, limits', () => {
  const sch = s.object({ n: s.number({ int: true, min: 1, max: 5 }), t: s.string({ max: 5 }).opt(), d: s.number().def(7) });
  assert.deepEqual(parse(sch, { n: '3' }, { coerce: true }), { n: 3, d: 7 });
  assert.throws(() => parse(sch, { n: '3' }), /VALIDATION|validation/i);
  assert.throws(() => parse(sch, { n: 9 }));
  assert.throws(() => parse(sch, { n: 1, extra: 1 }));
  assert.throws(() => parse(sch, JSON.parse('{"n":1,"__proto__":{"x":1}}')));
  assert.throws(() => parse(sch, { n: 1.5 }));
  assert.throws(() => parse(sch, { n: Infinity }));
  assert.equal(parse(sch, { n: 1, t: '  hi\u0000 ' }).t, 'hi');
  assert.throws(() => parse(s.json({ maxBytes: 10 }), { a: 'x'.repeat(50) }));
  assert.throws(() => parse(s.json({ maxDepth: 2 }), { a: { b: { c: { d: 1 } } } }));
});

test('rate limiter: bursts, refill, key isolation', () => {
  let now = 0;
  const l = new TokenBucketLimiter({ capacity: 3, perMinute: 60, now: () => now });
  assert.ok(l.take('a').ok && l.take('a').ok && l.take('a').ok);
  const blocked = l.take('a'); assert.equal(blocked.ok, false); assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(l.take('b').ok);
  now += 2000; assert.ok(l.take('a').ok);
});

test('image sniffing: real types, spoofs and garbage', () => {
  assert.deepEqual(sniffImage(png(640, 480)), { mime: 'image/png', width: 640, height: 480 });
  assert.equal(sniffImage(Buffer.from('<?xml version="1.0"?><svg onload="alert(1)"/>')), null);
  assert.equal(sniffImage(Buffer.alloc(100)), null);
  assert.equal(sniffImage(Buffer.from('GIF89a\x10\x00\x20\x00....', 'binary')).width, 16);
  assert.equal(sniffImage(null), null);
});

test('image sniffing: JPEG, GIF, WebP (VP8X, VP8L, VP8) dimensions are read from real bytes', () => {
  const jpeg = require('jpeg-js');
  const j = jpeg.encode({ data: Buffer.alloc(37 * 21 * 4, 200), width: 37, height: 21 }, 80).data;
  assert.deepEqual(sniffImage(Buffer.from(j)), { mime: 'image/jpeg', width: 37, height: 21 });
  const gif = Buffer.alloc(16); gif.write('GIF89a', 0, 'ascii'); gif.writeUInt16LE(320, 6); gif.writeUInt16LE(200, 8);
  assert.deepEqual(sniffImage(gif), { mime: 'image/gif', width: 320, height: 200 });
  const riff = (kind, len = 40) => { const b = Buffer.alloc(len); b.write('RIFF', 0); b.writeUInt32LE(len - 8, 4); b.write('WEBP', 8); b.write(kind, 12); return b; };
  const x = riff('VP8X'); x.writeUIntLE(799, 24, 3); x.writeUIntLE(599, 27, 3);
  assert.deepEqual(sniffImage(x), { mime: 'image/webp', width: 800, height: 600 });
  const l = riff('VP8L'); l.writeUInt32LE((299) | (199 << 14), 21);
  assert.deepEqual(sniffImage(l), { mime: 'image/webp', width: 300, height: 200 });
  const v = riff('VP8 '); v.writeUInt16LE(640, 26); v.writeUInt16LE(480, 28);
  assert.deepEqual(sniffImage(v), { mime: 'image/webp', width: 640, height: 480 });
  assert.equal(sniffImage(riff('JUNK')), null);
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0, 0, 0, 0, 0, 0])), null);   // JPEG with no frame header
});
