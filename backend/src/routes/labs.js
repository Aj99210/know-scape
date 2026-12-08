'use strict';
const { createRouter } = require('../lib/router');
const { s } = require('../lib/schema');
const physics = require('../domain/physics');
const chem = require('../domain/chem');

const api = createRouter('/api/labs', 'Labs');
const rate = { capacity: 60, perMinute: 60 };
const acidSchema = s.object({
  molarity: s.number({ min: 1e-6, max: 20 }), volumeMl: s.number({ min: 0, max: 10000 }),
  strength: s.enumOf(['strong', 'weak']).def('strong'), ka: s.number({ min: 1e-14, max: 1 }).opt(),
});
const baseSchema = s.object({
  molarity: s.number({ min: 1e-6, max: 20 }), volumeMl: s.number({ min: 0, max: 10000 }),
  strength: s.enumOf(['strong', 'weak']).def('strong'), kb: s.number({ min: 1e-14, max: 1 }).opt(),
});

api.post('/orbit', {
  summary: 'Orbit lab: analytic orbital elements + RK4 simulation (matches the 3D Orbit Lab parameters)', auth: 'none', rate,
  body: s.object({
    GM: s.number({ min: 0.01, max: 1e6 }).def(60), r0: s.number({ min: 0.1, max: 1e6 }).def(6),
    speedRatio: s.number({ min: 0, max: 3 }).def(0.85).describe('Launch speed as a multiple of circular speed'),
    angleDeg: s.number({ min: -89, max: 89 }).def(0).describe('Angle above the tangent (positive = outward)'),
    planetRadius: s.number({ min: 0, max: 1e5 }).def(1), simulate: s.boolean().def(true), samples: s.number({ int: true, min: 20, max: 600 }).def(240),
  }),
}, (req) => physics.orbit(req.valid.body));

api.post('/projectile', {
  summary: 'Projectile lab with optimal-angle analysis (shows why 45 degrees is not always best)', auth: 'none', rate,
  body: s.object({
    speed: s.number({ min: 0.1, max: 1e4 }), angleDeg: s.number({ min: 0, max: 90 }), height: s.number({ min: 0, max: 1e5 }).def(0),
    g: s.number({ min: 0.1, max: 100 }).def(9.81), points: s.number({ int: true, min: 5, max: 300 }).def(60),
  }),
}, (req) => physics.projectile(req.valid.body));

api.post('/pendulum', {
  summary: 'Exact pendulum period (any amplitude) via arithmetic-geometric mean', auth: 'none', rate,
  body: s.object({ length: s.number({ min: 0.01, max: 1e4 }), g: s.number({ min: 0.1, max: 100 }).def(9.81), amplitudeDeg: s.number({ min: 0, max: 179.9 }).def(10) }),
}, (req) => physics.pendulum(req.valid.body));

api.post('/gravity-drop', {
  summary: 'Fall time with and without air resistance (closed form). Demonstrates that mass does not matter in a vacuum.', auth: 'none', rate,
  body: s.object({
    height: s.number({ min: 0.01, max: 1e5 }), g: s.number({ min: 0.1, max: 100 }).def(9.81), airDensity: s.number({ min: 0, max: 100 }).def(0),
    objects: s.array(s.object({ name: s.string({ min: 1, max: 30 }), massKg: s.number({ min: 1e-6, max: 1e6 }), cdA: s.number({ min: 0, max: 100 }).def(0.01) }), { min: 1, max: 6 }),
  }),
}, (req) => physics.gravityDrop(req.valid.body));

api.post('/binary-search', {
  summary: 'Binary search trace and step bound for n sorted items', auth: 'none', rate,
  body: s.object({ n: s.number({ int: true, min: 1, max: 1e12 }), target: s.number({ int: true, min: 1, max: 1e12 }).opt() }),
}, (req) => physics.binarySearch(req.valid.body));

api.post('/chemistry/balance', {
  summary: 'Balance a chemical equation exactly (rational Gaussian elimination)', auth: 'none', rate,
  body: s.object({ equation: s.string({ min: 3, max: 300 }) }),
}, (req) => chem.balance(req.valid.body.equation));

api.post('/chemistry/neutralisation', {
  summary: 'pH of an acid + base mixture via charge-balance solver (strong/weak, monoprotic)', auth: 'none', rate,
  body: s.object({ acid: acidSchema, base: baseSchema }),
}, (req) => chem.neutralisation(req.valid.body));

api.post('/chemistry/titration', {
  summary: 'Titration curve and equivalence point', auth: 'none', rate,
  body: s.object({
    acid: acidSchema, base: baseSchema, points: s.number({ int: true, min: 10, max: 400 }).def(100),
  }),
}, (req) => {
  const { acid, base, points } = req.valid.body;
  return chem.titrationCurve({ acid: { ...acid, volumeMl: Math.max(acid.volumeMl, 0.001) }, base, points });
});

module.exports = api.router;
