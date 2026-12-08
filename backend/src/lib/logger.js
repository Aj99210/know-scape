'use strict';
const config = require('../config');
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };
const threshold = config.isTest ? LEVELS.silent : (LEVELS[config.logLevel] ?? LEVELS.info);

function emit(level, msg, extra) {
  if (LEVELS[level] < threshold) return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra });
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(line + '\n');
}
module.exports = {
  debug: (m, e) => emit('debug', m, e),
  info: (m, e) => emit('info', m, e),
  warn: (m, e) => emit('warn', m, e),
  error: (m, e) => emit('error', m, e),
};
