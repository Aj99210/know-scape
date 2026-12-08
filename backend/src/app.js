'use strict';
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const config = require('./config');
const requestId = require('./middleware/requestId');
const accessLog = require('./middleware/accessLog');
const { rateLimit } = require('./lib/rateLimit');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.set('query parser', 'simple'); // no nested-object query bombs (a[b][c]=...)
  app.set('etag', false);

  app.use(requestId);
  app.use(accessLog);
  app.use(helmet());
  app.use(compression({ threshold: 1024, filter: (req, res) => !String(res.getHeader('Content-Type') || '').includes('text/event-stream') && compression.filter(req, res) }));
  app.use(cors({
    origin: (origin, cb) => (!origin || (!config.corsOrigins.length && !config.isProd) || config.corsOrigins.includes(origin) ? cb(null, true) : cb(new Error('Not allowed by CORS'))),
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'Last-Event-ID', 'If-None-Match', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'ETag', 'RateLimit-Limit', 'RateLimit-Remaining', 'Retry-After', 'Idempotent-Replay'],
    maxAge: 600,
  }));
  app.use(rateLimit({ capacity: 300, perMinute: 300, name: 'global' }));
  app.use(express.json({ limit: config.limits.bodyBytes, strict: true }));

  app.get('/', (req, res) => res.json({ name: 'KNOWSCAPE API', docs: '/api/docs', openapi: '/api/openapi.json', health: '/api/health' }));
  app.use(require('./routes/meta'));
  app.use(require('./routes/auth'));
  app.use(require('./routes/worlds'));
  app.use(require('./routes/labs'));
  app.use(require('./routes/figures'));
  app.use(require('./routes/classes'));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
