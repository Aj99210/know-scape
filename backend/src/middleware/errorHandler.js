'use strict';
const log = require('../lib/logger');
const { HttpError, notFound, methodNotAllowed } = require('../lib/errors');
const registry = require('../lib/registry');

const toRegex = (p) => new RegExp('^' + p.replace(/:[A-Za-z]+/g, '[^/]+') + '/?$');

function notFoundHandler(req, res, next) {
  const allowed = new Set();
  for (const r of registry.routes) if (toRegex(r.path).test(req.path)) allowed.add(r.method.toUpperCase());
  if (allowed.size) {
    allowed.add('OPTIONS');
    res.set('Allow', [...allowed].join(', '));
    return next(methodNotAllowed(`${req.method} is not allowed here`, { allowed: [...allowed] }));
  }
  next(notFound(`No route for ${req.method} ${req.path}`));
}

function errorHandler(err, req, res, next) {
  let e = err;
  if (!(e instanceof HttpError)) {
    if (e.type === 'entity.parse.failed') e = new HttpError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    else if (e.type === 'entity.too.large') e = new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    else if (e.type === 'encoding.unsupported' || e.type === 'charset.unsupported') e = new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported encoding');
    else if (e.message === 'Not allowed by CORS') e = new HttpError(403, 'CORS_DENIED', 'Origin not allowed');
    else { log.error('unhandled error', { id: req.id, error: e.message, stack: e.stack }); e = new HttpError(500, 'INTERNAL', 'Internal server error'); }
  }
  if (res.headersSent) return res.end();
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.id } });
}

module.exports = { notFoundHandler, errorHandler };
