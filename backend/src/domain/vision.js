'use strict';
// Classical computer-vision feature extraction (NOT a neural network). It decodes the real pixels and measures:
// background, ink coverage, dominant colours, saturated colour regions (connected components), Sobel edge density,
// edge orientation (axis-aligned vs curved/diagonal) and left-right symmetry. From those it derives weak,
// explainable "visual hints" about which kind of lab a diagram could be.
const { PNG } = require('pngjs');
const jpeg = require('jpeg-js');

const MAX_ANALYSIS_PIXELS = 6e6;   // larger images are accepted but pixel analysis is skipped (event-loop protection)
const TARGET = 256;                // analysis resolution (longer side)

function decode(buffer, mime) {
  if (mime === 'image/png') { const p = PNG.sync.read(buffer); return { width: p.width, height: p.height, data: p.data }; }
  if (mime === 'image/jpeg') { const j = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 }); return { width: j.width, height: j.height, data: j.data }; }
  return null;
}

function downsample({ width, height, data }) {
  const f = Math.max(1, Math.ceil(Math.max(width, height) / TARGET));
  const w = Math.ceil(width / f), h = Math.ceil(height / f);
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = y * f; yy < Math.min(height, (y + 1) * f); yy++) for (let xx = x * f; xx < Math.min(width, (x + 1) * f); xx++) {
      const i = (yy * width + xx) * 4, a = data[i + 3] / 255;
      r += data[i] * a + 255 * (1 - a); g += data[i + 1] * a + 255 * (1 - a); b += data[i + 2] * a + 255 * (1 - a); n++;
    }
    const o = (y * w + x) * 3; rgb[o] = r / n; rgb[o + 1] = g / n; rgb[o + 2] = b / n;
  }
  return { w, h, rgb };
}

const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
function hueName(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 40) return max < 70 ? 'black' : max > 200 ? 'white' : 'grey';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  return h < 15 || h >= 345 ? 'red' : h < 45 ? 'orange' : h < 70 ? 'yellow' : h < 160 ? 'green' : h < 200 ? 'cyan' : h < 260 ? 'blue' : h < 300 ? 'purple' : 'pink';
}

function extract({ w, h, rgb }) {
  const N = w * h;
  // --- background = most common 5-bit colour
  const bins = new Map();
  for (let i = 0; i < N; i++) { const k = ((rgb[i * 3] >> 3) << 10) | ((rgb[i * 3 + 1] >> 3) << 5) | (rgb[i * 3 + 2] >> 3); bins.set(k, (bins.get(k) || 0) + 1); }
  let bgKey = 0, bgCount = 0; for (const [k, c] of bins) if (c > bgCount) { bgKey = k; bgCount = c; }
  const bg = [((bgKey >> 10) & 31) * 8 + 4, ((bgKey >> 5) & 31) * 8 + 4, (bgKey & 31) * 8 + 4];
  const fg = new Uint8Array(N); let fgCount = 0;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, dr = rgb[i * 3] - bg[0], dg = rgb[i * 3 + 1] - bg[1], db = rgb[i * 3 + 2] - bg[2];
    if (dr * dr + dg * dg + db * db > 40 * 40) { fg[i] = 1; fgCount++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  const inkRatio = fgCount / N;

  // --- dominant foreground colours (4-bit quantisation)
  const cb = new Map();
  for (let i = 0; i < N; i++) if (fg[i]) { const k = ((rgb[i * 3] >> 4) << 8) | ((rgb[i * 3 + 1] >> 4) << 4) | (rgb[i * 3 + 2] >> 4); cb.set(k, (cb.get(k) || 0) + 1); }
  const dominantColors = [...cb].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, c]) => {
    const r = ((k >> 8) & 15) * 16 + 8, g = ((k >> 4) & 15) * 16 + 8, b = (k & 15) * 16 + 8;
    return { hex: hex(r, g, b), name: hueName(r, g, b), percentOfInk: Math.round((c / Math.max(1, fgCount)) * 1000) / 10 };
  });

  // --- grayscale + Sobel
  const gray = new Float32Array(N);
  for (let i = 0; i < N; i++) gray[i] = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
  let edges = 0, axis = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const gx = -gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1] + gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1];
    const gy = -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
    if (Math.hypot(gx, gy) > 120) { edges++; const ax = Math.abs(gx), ay = Math.abs(gy); if (ax > 2.4 * ay || ay > 2.4 * ax) axis++; }
  }
  const edgeDensity = edges / N, axisAlignedEdges = edges ? axis / edges : 0;

  // --- saturated colour regions (connected components, 4-neighbour, iterative flood fill)
  const sat = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2]; if (Math.max(r, g, b) - Math.min(r, g, b) > 70 && Math.max(r, g, b) > 80) sat[i] = 1; }
  const seen = new Uint8Array(N), regions = [];
  for (let s = 0; s < N; s++) {
    if (!sat[s] || seen[s]) continue;
    const stack = [s]; seen[s] = 1; let area = 0, sr = 0, sg = 0, sb = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      area++; sr += rgb[i * 3]; sg += rgb[i * 3 + 1]; sb += rgb[i * 3 + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && sat[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack.push(i - 1); }
      if (x < w - 1 && sat[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack.push(i + 1); }
      if (y > 0 && sat[i - w] && !seen[i - w]) { seen[i - w] = 1; stack.push(i - w); }
      if (y < h - 1 && sat[i + w] && !seen[i + w]) { seen[i + w] = 1; stack.push(i + w); }
    }
    if (area / N >= 0.003) {
      const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      regions.push({ color: hueName(sr / area, sg / area, sb / area), hex: hex(sr / area, sg / area, sb / area), areaPercent: Math.round((area / N) * 1000) / 10,
        bbox: { x: +(x0 / w).toFixed(3), y: +(y0 / h).toFixed(3), w: +(bw / w).toFixed(3), h: +(bh / h).toFixed(3) }, fillRatio: +(area / (bw * bh)).toFixed(2) });
    }
  }
  regions.sort((a, b) => b.areaPercent - a.areaPercent);

  // --- left-right symmetry: share of ink pixels whose mirror image is also ink (+-1px tolerance for thin strokes)
  let matched = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!fg[y * w + x]) continue;
    const mx = w - 1 - x;
    if (fg[y * w + mx] || (mx > 0 && fg[y * w + mx - 1]) || (mx < w - 1 && fg[y * w + mx + 1])) matched++;
  }
  const same = matched, tot = fgCount;

  return {
    analysisSize: { width: w, height: h }, background: { hex: hex(...bg), percent: Math.round((1 - inkRatio) * 1000) / 10 },
    inkRatio: +inkRatio.toFixed(4), contentBox: fgCount ? { x: +(minX / w).toFixed(3), y: +(minY / h).toFixed(3), w: +((maxX - minX + 1) / w).toFixed(3), h: +((maxY - minY + 1) / h).toFixed(3) } : null,
    dominantColors, colorRegions: regions.slice(0, 5), edgeDensity: +edgeDensity.toFixed(4), axisAlignedEdges: +axisAlignedEdges.toFixed(3), curvedOrDiagonalEdges: +(edges ? 1 - axisAlignedEdges : 0).toFixed(3),
    symmetryLR: +(tot ? same / tot : 1).toFixed(3),
  };
}

// Weak, explainable priors derived from the measurements. Each hint says WHY, so reviewers can audit it.
function hints(f) {
  if (!f || f.inkRatio < 0.002) return [];
  const out = [];
  const liquid = f.colorRegions.find(r => r.fillRatio > 0.45 && r.bbox.y + r.bbox.h / 2 > 0.45 && r.bbox.w < 0.7);
  if (liquid) out.push({ type: 'reaction', score: 0.8, reason: `${liquid.color} filled region in the lower half of the figure (liquid-like)` });
  if (f.edgeDensity > 0.01 && f.axisAlignedEdges >= 0.85 && f.curvedOrDiagonalEdges <= 0.15) out.push({ type: 'algorithm', score: 0.7, reason: 'edges are almost entirely horizontal/vertical (boxes, grids, arrays)' });
  if (f.inkRatio < 0.25 && f.curvedOrDiagonalEdges >= 0.45 && f.edgeDensity > 0.005) out.push({ type: 'orbit', score: 0.6, reason: 'sparse figure dominated by curved strokes (orbits, arcs)' });
  return out;
}

function analyse(buffer, image) {
  if (!image) return { status: 'skipped', reason: 'no_image' };
  if (image.mime !== 'image/png' && image.mime !== 'image/jpeg') return { status: 'skipped', reason: 'unsupported_format_for_pixel_analysis' };
  if (image.width * image.height > MAX_ANALYSIS_PIXELS) return { status: 'skipped', reason: 'too_large_for_pixel_analysis' };
  try {
    const px = decode(buffer, image.mime);
    const features = extract(downsample(px));
    return { status: 'ok', method: 'classical-cv-v1', features, hints: hints(features) };
  } catch (e) {
    return { status: 'failed', reason: 'image_could_not_be_decoded', detail: String(e.message).slice(0, 120) };
  }
}

module.exports = { analyse, extract, downsample, hints, MAX_ANALYSIS_PIXELS };
