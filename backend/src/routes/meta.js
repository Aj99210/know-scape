'use strict';
const db = require('../store/db');
const hub = require('../lib/hub');
const metrics = require('../lib/metrics');
const openapi = require('../docs/openapi');
const { createRouter } = require('../lib/router');
const { unavailable } = require('../lib/errors');

const api = createRouter('/api', 'Meta');
const started = Date.now();

api.get('/health', { summary: 'Liveness probe', auth: 'none' }, () => ({ status: 'ok', service: 'knowscape-backend', version: require('../../package.json').version, uptimeSec: Math.round((Date.now() - started) / 1000), time: new Date().toISOString() }));

api.get('/ready', { summary: 'Readiness probe (store loaded and consistent)', auth: 'none' }, () => {
  let st;
  try { st = db.get(); } catch { throw unavailable('Store not ready'); }
  return { status: 'ready', schemaVersion: st.schemaVersion, classes: st.classes.length, students: st.students.length };
});

api.get('/metrics', { summary: 'Prometheus metrics', auth: 'none' }, (req, res) => { res.type('text/plain; version=0.0.4').send(metrics.render()); });
api.get('/openapi.json', { summary: 'OpenAPI 3 spec generated from live routes', auth: 'none', etag: true }, () => openapi.build());
api.get('/docs', { summary: 'Human-readable API reference', auth: 'none' }, (req, res) => { res.type('html').send(openapi.html()); });

metrics.gauge('knowscape_sse_clients', () => hub.clientCount());
metrics.gauge('knowscape_students', () => { try { return db.get().students.length; } catch { return 0; } });
metrics.gauge('knowscape_events_buffered', () => { try { return db.get().events.length; } catch { return 0; } });

module.exports = api.router;
