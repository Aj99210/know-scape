'use strict';
const config = require('./config');
const log = require('./lib/logger');
const db = require('./store/db');
const hub = require('./lib/hub');
const { purgeRevoked } = require('./middleware/auth');
const { createApp } = require('./app');

async function main() {
  await db.init();
  const app = createApp();
  const server = app.listen(config.port, () => log.info('listening', { port: config.port, env: config.env, db: config.dbFile }));
  if (config.teacher.generatedPassword && db.wasSeeded()) console.log(`\n  Dev teacher login: ${config.teacher.email}  /  ${config.teacher.password}\n  (random, shown once. Set TEACHER_PASSWORD in .env to choose your own.)\n`);
  server.headersTimeout = 15000; server.requestTimeout = 30000; server.keepAliveTimeout = 5000;

  setInterval(() => { purgeRevoked(db.get()); }, 10 * 60 * 1000).unref();

  let closing = false;
  const shutdown = (sig) => {
    if (closing) return; closing = true;
    log.info('shutting down', { signal: sig });
    hub.closeAll();
    server.close(() => { db.flush(); process.exit(0); });
    setTimeout(() => { db.flush(); process.exit(1); }, 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', { error: String(e && e.stack || e) }));
  process.on('uncaughtException', (e) => { log.error('uncaughtException', { error: e.stack }); shutdown('uncaughtException'); });
}

main().catch((e) => { console.error(e.message); process.exit(1); });
