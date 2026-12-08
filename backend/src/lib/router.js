'use strict';
// Declarative route helper: rate limit -> auth -> content-type guard -> validation -> idempotency -> handler -> ETag.
const crypto = require('crypto');
const express = require('express');
const registry = require('./registry');
const { parse, s } = require('./schema');
const { rateLimit } = require('./rateLimit');
const { requireAuth } = require('../middleware/auth');
const { unsupported, unprocessable, badRequest } = require('./errors');

const PARAM = s.string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/ });
const idem = new Map(); // scope -> {at, hash, status, body}
const IDEM_TTL = 10 * 60 * 1000;
setInterval(() => { const t = Date.now(); for (const [k, v] of idem) if (t - v.at > IDEM_TTL) idem.delete(k); }, 60000).unref();

function createRouter(prefix, tag) {
  const router = express.Router();
  const api = { router, prefix };

  for (const method of ['get', 'post', 'put', 'delete', 'patch']) {
    api[method] = (path, opts, handler) => {
      const full = prefix + path;
      const mws = [];
      mws.push((req, res, next) => { req.routePattern = `${method.toUpperCase()} ${full}`; next(); });
      if (opts.rate) mws.push(rateLimit({ ...opts.rate, name: full, keyFn: opts.rate.perUser ? (r) => (r.user ? r.user.id : r.ip) : undefined }));
      if (opts.auth && opts.auth !== 'none' && opts.auth !== 'ticket') mws.push(requireAuth(opts.auth));
      if (opts.raw) mws.push(express.raw({ type: opts.raw.types, limit: opts.raw.limit }));
      mws.push((req, res, next) => {
        try {
          for (const v of Object.values(req.params)) parse(PARAM, v, {}); // reject weird ids early
          if (opts.body) {
            const hasBody = Number(req.get('content-length') || 0) > 0 || req.get('transfer-encoding');
            if (hasBody && !req.is('application/json')) throw unsupported('Content-Type must be application/json');
            req.valid = { ...req.valid, body: parse(opts.body, req.body === undefined ? {} : req.body, {}) };
          }
          if (opts.query) req.valid = { ...req.valid, query: parse(opts.query, { ...req.query }, { coerce: true }) };
          next();
        } catch (e) { next(e); }
      });

      const run = async (req, res) => {
        const idemKey = opts.idempotent ? req.get('idempotency-key') : undefined;
        let scope, hash;
        if (opts.idempotent && idemKey) {
          if (!/^[\w-]{8,80}$/.test(idemKey)) throw badRequest('Idempotency-Key must be 8-80 chars of [A-Za-z0-9_-]');
          scope = `${req.user ? req.user.id : req.ip}|${full}|${idemKey}`;
          hash = crypto.createHash('sha1').update(JSON.stringify(req.valid && req.valid.body || {})).digest('hex');
          const hit = idem.get(scope);
          if (hit) {
            if (hit.hash !== hash) throw unprocessable('Idempotency-Key was already used with a different request body');
            res.set('Idempotent-Replay', 'true');
            return res.status(hit.status).json(hit.body);
          }
        }
        const out = await handler(req, res);
        if (res.headersSent || out === undefined) return;
        const status = out && out.__status ? out.__status : (opts.status || 200);
        const body = out && out.__status ? out.body : out;
        if (opts.etag && status === 200) {
          const etag = `W/"${crypto.createHash('sha1').update(JSON.stringify(body)).digest('base64url').slice(0, 20)}"`;
          res.set('ETag', etag);
          if (opts.cache) res.set('Cache-Control', opts.cache);
          if (req.get('if-none-match') === etag) return res.status(304).end();
        }
        if (scope) idem.set(scope, { at: Date.now(), hash, status, body });
        res.status(status).json(body);
      };
      const wrapped = (req, res, next) => { Promise.resolve(run(req, res)).catch(next); };
      const noStore = (req, res, nx) => { if (!opts.cache) res.set('Cache-Control', 'no-store'); nx(); };

      router[method](full, ...mws, noStore, wrapped);
      registry.routes.push({ method, path: full, tag, ...opts, handler: undefined });
    };
  }
  return api;
}

const created = (body) => ({ __status: 201, body });
module.exports = { createRouter, created };
