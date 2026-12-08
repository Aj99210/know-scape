'use strict';
// In-house token-bucket limiter with RateLimit-* headers. Keys are swept so memory stays bounded.
const { tooMany } = require('./errors');
const config = require('../config');

class TokenBucketLimiter {
  constructor({ capacity, perMinute, maxKeys = 50000, now = Date.now }) {
    this.capacity = capacity;
    this.refillPerMs = perMinute / 60000;
    this.maxKeys = maxKeys;
    this.now = now;
    this.buckets = new Map();
  }
  take(key) {
    const t = this.now();
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.sweep();
      b = { tokens: this.capacity, last: t };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(this.capacity, b.tokens + (t - b.last) * this.refillPerMs);
    b.last = t;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    const retryAfterSec = ok ? 0 : Math.ceil((1 - b.tokens) / this.refillPerMs / 1000);
    return { ok, remaining: Math.floor(b.tokens), limit: this.capacity, retryAfterSec };
  }
  sweep() {
    const t = this.now();
    for (const [k, b] of this.buckets) {
      if (b.tokens + (t - b.last) * this.refillPerMs >= this.capacity) this.buckets.delete(k);
    }
    if (this.buckets.size >= this.maxKeys) this.buckets.clear(); // last resort under attack
  }
}

function rateLimit({ capacity, perMinute, name = 'global', keyFn }) {
  if (config.rateLimitDisabled) return (req, res, next) => next();
  const limiter = new TokenBucketLimiter({ capacity, perMinute });
  const timer = setInterval(() => limiter.sweep(), 60000); timer.unref();
  const mw = (req, res, next) => {
    const key = `${name}:${keyFn ? keyFn(req) : req.ip}`;
    const r = limiter.take(key);
    res.set('RateLimit-Limit', String(r.limit));
    res.set('RateLimit-Remaining', String(r.remaining));
    if (!r.ok) {
      res.set('Retry-After', String(r.retryAfterSec));
      return next(tooMany('Too many requests, slow down.', { retryAfterSec: r.retryAfterSec }));
    }
    next();
  };
  mw.limiter = limiter;
  return mw;
}

module.exports = { rateLimit, TokenBucketLimiter };
