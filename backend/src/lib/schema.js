'use strict';
// Tiny, dependency-free schema validator that also emits JSON Schema (used for OpenAPI generation).
const { validation } = require('./errors');
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function make(spec) {
  const n = { ...spec };
  n.opt = () => make({ ...spec, optional: true });
  n.def = (d) => make({ ...spec, optional: true, default: d });
  n.describe = (description) => make({ ...spec, description });
  return n;
}

function run(node, v, path, ctx) {
  if (v === undefined) {
    if ('default' in node) return node.default;
    if (node.optional) return undefined;
    ctx.issues.push({ path, message: 'is required' });
    return undefined;
  }
  return node.check(v, path, ctx);
}

const s = {
  string({ min = 0, max = 1000, pattern, enum: en, lower = false, multiline = false, format } = {}) {
    return make({
      kind: 'string',
      check(v, path, ctx) {
        if (typeof v !== 'string') { ctx.issues.push({ path, message: 'must be a string' }); return undefined; }
        let out = v.normalize('NFC').replace(CONTROL, '');
        if (!multiline) out = out.replace(/[\r\n\t]+/g, ' ');
        out = out.trim();
        if (lower) out = out.toLowerCase();
        if (out.length < min) ctx.issues.push({ path, message: min === 1 ? 'must not be empty' : `must be at least ${min} characters` });
        else if (out.length > max) ctx.issues.push({ path, message: `must be at most ${max} characters` });
        else if (pattern && !pattern.test(out)) ctx.issues.push({ path, message: 'has an invalid format' });
        else if (en && !en.includes(out)) ctx.issues.push({ path, message: `must be one of: ${en.join(', ')}` });
        return out;
      },
      json: () => ({ type: 'string', minLength: min || undefined, maxLength: max, pattern: pattern && pattern.source, enum: en, format }),
    });
  },
  number({ min = -Infinity, max = Infinity, int = false } = {}) {
    return make({
      kind: 'number',
      check(v, path, ctx) {
        let x = v;
        if (ctx.coerce && typeof v === 'string' && v.trim() !== '') x = Number(v);
        if (typeof x !== 'number' || !Number.isFinite(x)) { ctx.issues.push({ path, message: 'must be a finite number' }); return undefined; }
        if (int && !Number.isInteger(x)) ctx.issues.push({ path, message: 'must be an integer' });
        else if (x < min || x > max) ctx.issues.push({ path, message: `must be between ${min} and ${max}` });
        return x;
      },
      json: () => ({ type: int ? 'integer' : 'number', minimum: Number.isFinite(min) ? min : undefined, maximum: Number.isFinite(max) ? max : undefined }),
    });
  },
  boolean() {
    return make({
      kind: 'boolean',
      check(v, path, ctx) {
        if (ctx.coerce && (v === 'true' || v === 'false')) return v === 'true';
        if (typeof v !== 'boolean') { ctx.issues.push({ path, message: 'must be a boolean' }); return undefined; }
        return v;
      },
      json: () => ({ type: 'boolean' }),
    });
  },
  enumOf(values) { return s.string({ enum: values, max: 80 }); },
  array(item, { min = 0, max = 100 } = {}) {
    return make({
      kind: 'array',
      check(v, path, ctx) {
        if (!Array.isArray(v)) { ctx.issues.push({ path, message: 'must be an array' }); return undefined; }
        if (v.length < min || v.length > max) { ctx.issues.push({ path, message: `must contain ${min}-${max} items` }); return undefined; }
        return v.map((x, i) => run(item, x, `${path}[${i}]`, ctx));
      },
      json: () => ({ type: 'array', items: item.json(), minItems: min || undefined, maxItems: max }),
    });
  },
  object(shape, { strict = true } = {}) {
    return make({
      kind: 'object',
      check(v, path, ctx) {
        if (v === null || typeof v !== 'object' || Array.isArray(v)) { ctx.issues.push({ path, message: 'must be an object' }); return undefined; }
        const out = {};
        for (const k of Object.keys(v)) {
          if (BLOCKED_KEYS.has(k)) { ctx.issues.push({ path: path ? `${path}.${k}` : k, message: 'forbidden key' }); continue; }
          if (strict && !(k in shape)) ctx.issues.push({ path: path ? `${path}.${k}` : k, message: 'unknown field' });
        }
        for (const [k, node] of Object.entries(shape)) {
          const val = run(node, v[k], path ? `${path}.${k}` : k, ctx);
          if (val !== undefined) out[k] = val;
        }
        return out;
      },
      json: () => ({
        type: 'object', additionalProperties: !strict,
        properties: Object.fromEntries(Object.entries(shape).map(([k, n]) => [k, n.json()])),
        required: Object.entries(shape).filter(([, n]) => !n.optional && !('default' in n)).map(([k]) => k),
      }),
    });
  },
  // Free-form JSON with hard limits on depth and serialized size (guards against payload bombs).
  json({ maxBytes = 1024, maxDepth = 4 } = {}) {
    const depthOk = (x, d) => {
      if (d > maxDepth) return false;
      if (x && typeof x === 'object') {
        for (const k of Object.keys(x)) { if (BLOCKED_KEYS.has(k) || !depthOk(x[k], d + 1)) return false; }
      }
      return true;
    };
    return make({
      kind: 'json',
      check(v, path, ctx) {
        if (!depthOk(v, 0)) { ctx.issues.push({ path, message: `too deep (max ${maxDepth}) or contains forbidden keys` }); return undefined; }
        if (Buffer.byteLength(JSON.stringify(v)) > maxBytes) { ctx.issues.push({ path, message: `exceeds ${maxBytes} bytes` }); return undefined; }
        return v;
      },
      json: () => ({ type: 'object', additionalProperties: true, description: `Free-form JSON, max ${maxBytes} bytes, depth ${maxDepth}` }),
    });
  },
};

function parse(node, value, { coerce = false } = {}) {
  const ctx = { issues: [], coerce };
  const out = run(node, value, '', ctx);
  if (ctx.issues.length) throw validation(ctx.issues);
  return out;
}

module.exports = { s, parse };
