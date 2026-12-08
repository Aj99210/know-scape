'use strict';
// Live Server-Sent Events stream.
const crypto = require('crypto');
const db = require('../../store/db');
const hub = require('../../lib/hub');
const { s } = require('../../lib/schema');
const { notFound, unauthorized, unavailable } = require('../../lib/errors');
const { api, tickets, classFor } = require('./shared');

// ---------- Teacher: live stream (SSE) ----------
api.post('/:classId/stream-ticket', { summary: 'Get a single-use 60s ticket for the SSE stream (EventSource cannot send headers)', auth: 'teacher', rate: { capacity: 30, perMinute: 30, perUser: true } }, (req) => {
  const { cls } = classFor(req);
  const ticket = crypto.randomBytes(24).toString('base64url');
  tickets.set(ticket, { userId: req.user.id, classId: cls.id, exp: Date.now() + 60000 });
  return { ticket, expiresInSec: 60, url: `/api/classes/${cls.id}/stream?ticket=${ticket}` };
});

api.get('/:classId/stream', {
  summary: 'Server-Sent Events: live activity, roster and assignment updates. Supports Last-Event-ID replay.', auth: 'none', rate: { capacity: 30, perMinute: 30 },
  query: s.object({ ticket: s.string({ min: 20, max: 80, pattern: /^[A-Za-z0-9_-]+$/ }) }),
}, (req, res) => {
  const t = tickets.get(req.valid.query.ticket);
  tickets.delete(req.valid.query.ticket); // single use
  if (!t || t.exp < Date.now() || t.classId !== req.params.classId) throw unauthorized('Invalid or expired stream ticket');
  if (!db.get().classes.some(c => c.id === t.classId)) throw notFound('Class not found');
  if (!hub.subscribe(t.classId, req, res)) throw unavailable('Live stream capacity reached for this class');
});
