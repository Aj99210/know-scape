'use strict';
// Route modules register on the shared router; the order here is the matching order.
const { api } = require('./shared');
require('./roster');
require('./student');
require('./insights');
require('./stream');

module.exports = api.router;
