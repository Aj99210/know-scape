'use strict';
// Streaming spike detector: per key it keeps an exponentially-weighted mean/variance of "events per minute" and
// raises an alert when the current minute is a statistical outlier (z-score) with a minimum absolute count.
class SpikeDetector {
  constructor({ alpha = 0.3, minCount = 3, zThreshold = 3, cooldownMs = 5 * 60000 } = {}) {
    Object.assign(this, { alpha, minCount, zThreshold, cooldownMs });
    this.state = new Map();
  }
  observe(key, now = Date.now()) {
    const minute = Math.floor(now / 60000);
    let s = this.state.get(key);
    if (!s) { s = { minute, count: 0, mean: 0, variance: 0, lastAlert: 0 }; this.state.set(key, s); }
    if (minute > s.minute) {                                       // roll the window; empty minutes count as zeros
      const gap = Math.min(minute - s.minute, 30);
      for (let i = 0; i < gap; i++) { const c = i === 0 ? s.count : 0; const diff = c - s.mean; s.mean += this.alpha * diff; s.variance = (1 - this.alpha) * (s.variance + this.alpha * diff * diff); }
      s.minute = minute; s.count = 0;
    }
    s.count += 1;
    const sd = Math.sqrt(s.variance) + 0.5;
    const z = (s.count - s.mean) / sd;
    if (s.count >= this.minCount && z >= this.zThreshold && now - s.lastAlert >= this.cooldownMs) {
      s.lastAlert = now;
      return { count: s.count, baseline: Math.round(s.mean * 100) / 100, zScore: Math.round(z * 100) / 100 };
    }
    if (this.state.size > 20000) this.state.clear();
    return null;
  }
}
module.exports = { SpikeDetector };
