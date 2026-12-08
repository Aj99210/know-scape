'use strict';
// Server-Sent Events hub: per-class channels, heartbeat, replay via Last-Event-ID, client caps, clean shutdown.
const MAX_CLIENTS_PER_CLASS = 50;
const REPLAY = 200;
const channels = new Map(); // classId -> { clients:Set, buffer:[{id,event,data}], nextId }

function channel(classId) {
  let c = channels.get(classId);
  if (!c) { c = { clients: new Set(), buffer: [], nextId: 1 }; channels.set(classId, c); }
  return c;
}
const frame = (m) => `${m.id === undefined ? '' : `id: ${m.id}\n`}event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`;

function publish(classId, event, data) {
  const c = channel(classId);
  const msg = { id: c.nextId++, event, data };
  c.buffer.push(msg);
  if (c.buffer.length > REPLAY) c.buffer.shift();
  for (const res of c.clients) { try { res.write(frame(msg)); } catch { c.clients.delete(res); } }
  return msg.id;
}

// Returns false when the per-class client cap is reached.
function subscribe(classId, req, res) {
  const c = channel(classId);
  if (c.clients.size >= MAX_CLIENTS_PER_CLASS) return false;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const last = Number.parseInt(req.get('last-event-id') || '', 10);
  if (Number.isFinite(last)) for (const m of c.buffer) if (m.id > last) res.write(frame(m));
  res.write(frame({ event: 'hello', data: { classId, serverTime: new Date().toISOString() } }));
  c.clients.add(res);
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch { /* closed */ } }, 15000);
  hb.unref();
  req.on('close', () => { clearInterval(hb); c.clients.delete(res); if (!c.clients.size && !c.buffer.length) channels.delete(classId); });
  return true;
}

const clientCount = () => [...channels.values()].reduce((n, c) => n + c.clients.size, 0);
function closeAll() {
  for (const c of channels.values()) for (const res of c.clients) { try { res.write('event: bye\ndata: {}\n\n'); res.end(); } catch { /* ignore */ } }
  channels.clear();
}
const drop = (classId) => { const c = channels.get(classId); if (c) { for (const r of c.clients) { try { r.end(); } catch { /* ignore */ } } channels.delete(classId); } };

module.exports = { publish, subscribe, clientCount, closeAll, drop };
