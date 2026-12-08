'use strict';
const crypto = require('crypto');

const int = (v, d, min, max) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};

function load(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const prod = nodeEnv === 'production';
  const cfg = {
    env: nodeEnv,
    isProd: prod,
    isTest: nodeEnv === 'test',
    port: int(env.PORT, 4000, 0, 65535),
    logLevel: env.LOG_LEVEL || 'info',
    corsOrigins: (env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true' ? 1 : 0,
    jwtSecret: env.JWT_SECRET || '',
    teacher: {
      email: (env.TEACHER_EMAIL || 'teacher@knowscape.dev').toLowerCase(),
      password: env.TEACHER_PASSWORD || (prod ? '' : crypto.randomBytes(9).toString('base64url')),
      generatedPassword: !env.TEACHER_PASSWORD && !prod,   // dev only: random, printed once on first boot
      name: env.TEACHER_NAME || 'Ms. Rao',
    },
    dbFile: env.DB_FILE || './data/db.json',
    rateLimitDisabled: env.RATE_LIMIT_DISABLED === '1' && !prod,   // for load tests only; ignored in production
    limits: { classCapacity: 200, maxClassesPerTeacher: 25, bodyBytes: 32 * 1024, imageBytes: 8 * 1024 * 1024 },
  };

  // Fail fast on unsafe production configuration.
  const problems = [];
  if (prod && cfg.jwtSecret.length < 32) problems.push('JWT_SECRET must be set (min 32 chars) in production');
  if (prod && cfg.teacher.password.length < 10) problems.push('TEACHER_PASSWORD must be set (min 10 chars) in production');
  if (problems.length) throw new Error(`Invalid configuration:\n - ${problems.join('\n - ')}`);

  if (!cfg.jwtSecret) cfg.jwtSecret = crypto.randomBytes(48).toString('hex'); // dev/test: ephemeral
  return cfg;
}

module.exports = load();
module.exports.load = load;
