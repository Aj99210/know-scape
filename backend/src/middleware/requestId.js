'use strict';
const crypto = require('crypto');
module.exports = (req, res, next) => {
  const inbound = req.get('x-request-id');
  req.id = inbound && /^[\w-]{8,64}$/.test(inbound) ? inbound : crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  next();
};
