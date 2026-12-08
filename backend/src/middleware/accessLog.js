'use strict';
const log = require('../lib/logger');
const metrics = require('../lib/metrics');

module.exports = (req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const route = req.routePattern || 'unmatched';
    metrics.observe(req.method, route, res.statusCode, ms);
    log.info('request', { id: req.id, method: req.method, route, status: res.statusCode, ms: +ms.toFixed(1), user: req.user && req.user.id, ip: req.ip });
  });
  next();
};
