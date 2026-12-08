'use strict';
// Deterministic k-means (k-means++ init, restarts) with silhouette-based choice of k. Used to group students
// with similar mastery profiles so a teacher can assign one fix lab per group.
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const d2 = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return s; };

function kmeans(points, k, seed = 42, restarts = 8) {
  let best = null;
  for (let r = 0; r < restarts; r++) {
    const rand = rng(seed + r * 7919);
    const cents = [points[Math.floor(rand() * points.length)].slice()];
    while (cents.length < k) {                                   // k-means++ seeding
      const dist = points.map(p => Math.min(...cents.map(c => d2(p, c))));
      const total = dist.reduce((a, b) => a + b, 0);
      if (total === 0) break;
      let x = rand() * total, i = 0; while (x > dist[i] && i < dist.length - 1) { x -= dist[i]; i++; }
      cents.push(points[i].slice());
    }
    if (cents.length < k) continue;
    let assign = new Array(points.length).fill(0);
    for (let it = 0; it < 100; it++) {
      let changed = false;
      points.forEach((p, i) => { let b = 0, bd = Infinity; cents.forEach((c, j) => { const d = d2(p, c); if (d < bd) { bd = d; b = j; } }); if (assign[i] !== b) { assign[i] = b; changed = true; } });
      cents.forEach((c, j) => { const m = points.filter((_, i) => assign[i] === j); if (m.length) for (let d = 0; d < c.length; d++) c[d] = m.reduce((a, p) => a + p[d], 0) / m.length; });
      if (!changed) break;
    }
    const inertia = points.reduce((a, p, i) => a + d2(p, cents[assign[i]]), 0);
    if (!best || inertia < best.inertia) best = { assign, centroids: cents.map(c => c.slice()), inertia };
  }
  return best;
}

function silhouette(points, assign, k) {
  if (k < 2) return 0;
  let total = 0;
  points.forEach((p, i) => {
    const mean = (c) => { const m = points.filter((_, j) => assign[j] === c && j !== i); return m.length ? m.reduce((a, q) => a + Math.sqrt(d2(p, q)), 0) / m.length : 0; };
    const own = points.filter((_, j) => assign[j] === assign[i]).length;
    if (own <= 1) return;                                          // singleton clusters score 0
    const a = mean(assign[i]); let b = Infinity;
    for (let c = 0; c < k; c++) if (c !== assign[i] && points.some((_, j) => assign[j] === c)) b = Math.min(b, mean(c));
    total += Math.max(a, b) === 0 ? 0 : (b - a) / Math.max(a, b);
  });
  return total / points.length;
}

// Picks k in [2, kMax] by silhouette; returns a single group when no clear structure exists (silhouette < 0.25).
function autoCluster(points, kMax = 4) {
  const distinct = new Set(points.map(p => p.join(','))).size;
  if (points.length < 4 || distinct < 2) return { k: 1, assign: points.map(() => 0), centroids: null, silhouette: 0 };
  let best = { k: 1, assign: points.map(() => 0), centroids: null, silhouette: 0 };
  for (let k = 2; k <= Math.min(kMax, distinct, points.length - 1); k++) {
    const r = kmeans(points, k); if (!r) continue;
    const sil = silhouette(points, r.assign, k);
    if (sil > best.silhouette && sil >= 0.25) best = { k, assign: r.assign, centroids: r.centroids, silhouette: sil };
  }
  return { ...best, silhouette: Math.round(best.silhouette * 1000) / 1000 };
}

module.exports = { kmeans, silhouette, autoCluster };
