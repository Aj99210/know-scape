'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');
const vision = require('../src/domain/vision');
const { classify } = require('../src/domain/figureAnalyzer');
const { start } = require('./helpers');

// ---- synthetic test images drawn pixel by pixel ----
function canvas(w, h, bg = [255, 255, 255]) {
  const p = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { p.data[i * 4] = bg[0]; p.data[i * 4 + 1] = bg[1]; p.data[i * 4 + 2] = bg[2]; p.data[i * 4 + 3] = 255; }
  const px = (x, y, c) => { if (x >= 0 && y >= 0 && x < w && y < h) { const i = (y * w + x) * 4; p.data[i] = c[0]; p.data[i + 1] = c[1]; p.data[i + 2] = c[2]; } };
  return {
    p, px,
    rect(x0, y0, x1, y1, c) { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px(x, y, c); },
    box(x0, y0, x1, y1, c) { for (let x = x0; x <= x1; x++) { px(x, y0, c); px(x, y1, c); px(x, y0 + 1, c); px(x, y1 - 1, c); } for (let y = y0; y <= y1; y++) { px(x0, y, c); px(x1, y, c); px(x0 + 1, y, c); px(x1 - 1, y, c); } },
    ring(cx, cy, r, c) { for (let a = 0; a < 6.2832; a += 0.002) for (let t = 0; t < 2; t++) px(Math.round(cx + (r + t) * Math.cos(a)), Math.round(cy + (r + t) * Math.sin(a)), c); },
    buffer() { return PNG.sync.write(p); },
  };
}
const flask = () => { const c = canvas(400, 300); c.box(150, 40, 250, 270, [0, 0, 0]); c.rect(155, 170, 245, 265, [255, 140, 0]); return c; };

test('vision: finds the liquid-coloured region, edges and ink in a flask-like drawing', () => {
  const r = vision.analyse(flask().buffer(), { mime: 'image/png', width: 400, height: 300 });
  assert.equal(r.status, 'ok');
  const f = r.features;
  assert.ok(f.background.percent > 85);                                                                  // white page found
  assert.ok(f.inkRatio > 0.05 && f.inkRatio < 0.2);
  const liquid = f.colorRegions[0];
  assert.equal(liquid.color, 'orange'); assert.ok(liquid.fillRatio > 0.9); assert.ok(liquid.bbox.y > 0.5);   // lower half
  assert.ok(f.axisAlignedEdges > 0.8);                                                                   // rectilinear glass outline
  assert.ok(r.hints.some(h => h.type === 'reaction' && /liquid/.test(h.reason)));
});

test('vision: curved sparse drawing hints orbit; boxes hint algorithm', () => {
  const o = canvas(400, 400); o.ring(200, 200, 140, [0, 0, 0]); o.ring(200, 200, 80, [0, 0, 0]);
  const orbit = vision.analyse(o.buffer(), { mime: 'image/png', width: 400, height: 400 });
  assert.ok(orbit.features.curvedOrDiagonalEdges > 0.4, `curved=${orbit.features.curvedOrDiagonalEdges}`);
  assert.ok(orbit.hints.some(h => h.type === 'orbit'));
  assert.ok(orbit.features.symmetryLR > 0.8, `sym=${orbit.features.symmetryLR}`);

  const a = canvas(500, 120); for (let i = 0; i < 8; i++) a.box(10 + i * 60, 30, 60 + i * 60, 90, [0, 0, 0]);
  const arr = vision.analyse(a.buffer(), { mime: 'image/png', width: 500, height: 120 });
  assert.ok(arr.hints.some(h => h.type === 'algorithm'), JSON.stringify(arr.features));
});

test('vision: blank image, JPEG input, unsupported format, undecodable and oversized are all handled', () => {
  const blank = vision.analyse(canvas(200, 200).buffer(), { mime: 'image/png', width: 200, height: 200 });
  assert.equal(blank.status, 'ok'); assert.deepEqual(blank.hints, []); assert.ok(blank.features.inkRatio < 0.002);

  const raw = flask().p; const jp = jpeg.encode({ data: raw.data, width: 400, height: 300 }, 90).data;
  const j = vision.analyse(Buffer.from(jp), { mime: 'image/jpeg', width: 400, height: 300 });
  assert.equal(j.status, 'ok'); assert.equal(j.features.colorRegions[0].color, 'orange');

  assert.equal(vision.analyse(Buffer.alloc(50), { mime: 'image/gif', width: 20, height: 20 }).reason, 'unsupported_format_for_pixel_analysis');
  const garbage = flask().buffer(); garbage.fill(7, 60);                                  // valid header, corrupt body
  assert.equal(vision.analyse(garbage, { mime: 'image/png', width: 400, height: 300 }).status, 'failed');
  assert.equal(vision.analyse(Buffer.alloc(10), { mime: 'image/png', width: 5000, height: 5000 }).reason, 'too_large_for_pixel_analysis');   // no decode attempted
  assert.equal(vision.analyse(null, null).reason, 'no_image');
});

test('classify: visual evidence alone is capped and flagged; text+visual outranks either', () => {
  const hint = [{ type: 'reaction', score: 0.8, reason: 'x' }];
  const visualOnly = classify('', { visualHints: hint });
  assert.equal(visualOnly.type, 'reaction'); assert.ok(visualOnly.confidence <= 0.5); assert.equal(visualOnly.evidence, 'visual-only');
  const both = classify('acid in a flask', { visualHints: hint });
  const textOnly = classify('acid in a flask');
  assert.equal(both.evidence, 'text+visual'); assert.ok(both.confidence >= textOnly.confidence);
  assert.ok(classify('acid flask orbit satellite').candidates.length >= 2);       // ranked alternatives
});

let t, teacher;
before(async () => { t = await start(); teacher = await t.login(); });
after(async () => { await t.close(); });

test('API: unknown diagram -> flagged -> teacher override -> system learns -> next similar figure recognised', async () => {
  const post = (caption, buf) => t.call('POST', '/api/figures/analyze?caption=' + encodeURIComponent(caption), { token: teacher, raw: buf, headers: { 'content-type': 'image/png' } });
  const blankImg = canvas(320, 240).buffer();

  const unknown = await post('Capacitor discharge through a resistor network', blankImg);
  assert.equal(unknown.status, 201);
  assert.equal(unknown.body.spec.vision.status, 'ok');
  assert.ok(unknown.body.spec.warnings.some(w => /override/.test(w)));
  assert.equal(unknown.body.spec.type, 'other'); assert.equal(unknown.body.spec.suggestedWorldId, null);

  // teacher says: this is really a "pendulum"-style oscillation lab (closest available lab)
  const fixed = await t.call('POST', `/api/figures/${unknown.body.id}/override`, { token: teacher, body: { type: 'pendulum' } });
  assert.equal(fixed.body.spec.type, 'pendulum'); assert.equal(fixed.body.spec.suggestedWorldId, 'pendulum'); assert.ok(fixed.body.learnedTokens >= 3);
  assert.equal(fixed.body.spec.corrected.from, 'other');

  const again = await post('Capacitor discharge in another resistor network', canvas(300, 300, [250, 250, 250]).buffer());
  assert.equal(again.body.spec.type, 'pendulum');                       // vocabulary learned from the correction
  assert.ok(again.body.spec.matchedTerms.some(x => x.startsWith('learned:')));

  assert.equal((await t.call('POST', `/api/figures/${unknown.body.id}/override`, { token: teacher, body: { type: 'nonsense' } })).status, 400);
});

test('API: corrupt-but-valid-header image does not 500; flagged instead', async () => {
  const bad = flask().buffer(); bad.fill(9, 60);
  const r = await t.call('POST', '/api/figures/analyze?caption=acid%20base%20flask', { token: teacher, raw: bad, headers: { 'content-type': 'image/png' } });
  assert.equal(r.status, 201); assert.equal(r.body.spec.vision.status, 'failed'); assert.equal(r.body.spec.type, 'reaction');
  assert.ok(r.body.spec.warnings.some(w => /could not be decoded/.test(w)));
});

test('API: image-only upload (no caption) uses pixels, stays low confidence and needs review', async () => {
  const r = await t.call('POST', '/api/figures/analyze', { token: teacher, raw: flask().buffer(), headers: { 'content-type': 'image/png' } });
  assert.equal(r.status, 201); assert.equal(r.body.spec.type, 'reaction'); assert.equal(r.body.spec.evidence, 'visual-only');
  assert.ok(r.body.spec.confidence <= 0.5); assert.ok(r.body.spec.needs_review.length > 0);
  assert.ok(r.body.spec.candidates[0].type === 'reaction');
});
