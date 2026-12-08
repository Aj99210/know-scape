'use strict';
// Closed-form + numerical (RK4) physics used by the labs and to cross-check prediction answers.
const { unprocessable } = require('../lib/errors');

const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const round = (x, p = 6) => (x === null || x === undefined || !Number.isFinite(x) ? x : Number(x.toPrecision(p)));

function orbit({ GM, r0, speedRatio, angleDeg, planetRadius, simulate, samples }) {
  if (r0 <= planetRadius) throw unprocessable('Start radius must be larger than the planet radius');
  const vc = Math.sqrt(GM / r0), v = speedRatio * vc;
  const vr = v * Math.sin(rad(angleDeg)), vt = v * Math.cos(rad(angleDeg));
  const h = r0 * vt, E = (v * v) / 2 - GM / r0;
  const epsE = 1e-9 * (GM / r0);
  const e = Math.sqrt(Math.max(0, 1 + (2 * E * h * h) / (GM * GM)));
  const radial = Math.abs(h) < 1e-12;

  let type;
  if (radial) type = E < -epsE ? 'radial-fall' : 'radial-escape';
  else if (E < -epsE) type = e < 1e-3 ? 'circular' : 'elliptical';
  else if (E <= epsE) type = 'parabolic';
  else type = 'hyperbolic';
  const bound = E < -epsE;

  const a = bound ? -GM / (2 * E) : null;
  const rp = radial ? 0 : (h * h) / (GM * (1 + e));
  const ra = bound && !radial ? (h * h) / (GM * (1 - e)) : null;
  const period = bound && !radial ? 2 * Math.PI * Math.sqrt((a ** 3) / GM) : null;
  const willCrash = rp < planetRadius && (bound || vr < 0 || radial);
  const analytic = {
    type, bound, eccentricity: round(e), semiMajorAxis: round(a), periapsis: round(rp), apoapsis: round(ra), period: round(period),
    circularSpeed: round(vc), escapeSpeed: round(Math.sqrt(2) * vc), launchSpeed: round(v),
    specificEnergy: round(E), angularMomentum: round(h), willCrash,
  };
  if (!simulate) return { analytic };

  // RK4 with step size proportional to r^1.5 (small near periapsis) for accuracy on eccentric orbits.
  const tRef = 2 * Math.PI * Math.sqrt((r0 ** 3) / GM);
  const tMax = period ? 2 * period : 3 * tRef;
  const baseDt = tRef / 2000, MAX_STEPS = 80000;
  let x = r0, y = 0, vx = vr, vy = vt, t = 0, steps = 0, outcome = 'timeout', crashTime = null;
  const acc = (px, py) => { const r2 = px * px + py * py, r3 = r2 * Math.sqrt(r2); return [-GM * px / r3, -GM * py / r3]; };
  const traj = [[0, round(x, 5), round(y, 5)]];
  const every = tMax / samples; let next = every;
  while (steps < MAX_STEPS && t < tMax) {
    const r = Math.hypot(x, y);
    if (r <= planetRadius) { outcome = 'crashed'; crashTime = t; break; }
    if (r > 100 * r0) { outcome = 'escaped'; break; }
    const dt = Math.min(baseDt * Math.pow(r / r0, 1.5), tMax - t);
    const [ax1, ay1] = acc(x, y);
    const [ax2, ay2] = acc(x + 0.5 * dt * vx, y + 0.5 * dt * vy);
    const k2x = vx + 0.5 * dt * ax1, k2y = vy + 0.5 * dt * ay1;
    const [ax3, ay3] = acc(x + 0.5 * dt * k2x, y + 0.5 * dt * k2y);
    const k3x = vx + 0.5 * dt * ax2, k3y = vy + 0.5 * dt * ay2;
    const [ax4, ay4] = acc(x + dt * k3x, y + dt * k3y);
    const k4x = vx + dt * ax3, k4y = vy + dt * ay3;
    x += (dt / 6) * (vx + 2 * k2x + 2 * k3x + k4x); y += (dt / 6) * (vy + 2 * k2y + 2 * k3y + k4y);
    vx += (dt / 6) * (ax1 + 2 * ax2 + 2 * ax3 + ax4); vy += (dt / 6) * (ay1 + 2 * ay2 + 2 * ay3 + ay4);
    t += dt; steps++;
    if (t >= next) { traj.push([round(t, 5), round(x, 5), round(y, 5)]); next += every; }
  }
  if (outcome === 'timeout') outcome = bound ? 'bound' : 'escaped';
  if (steps >= MAX_STEPS && outcome === 'bound') outcome = 'bound';
  const Eend = (vx * vx + vy * vy) / 2 - GM / Math.hypot(x, y);
  return {
    analytic,
    simulation: { outcome, steps, endTime: round(t), crashTime: round(crashTime), energyDriftRelative: round(Math.abs((Eend - E) / E || 0), 3), trajectory: traj },
  };
}

function projectile({ speed, angleDeg, height, g, points }) {
  const vx = speed * Math.cos(rad(angleDeg)), vy = speed * Math.sin(rad(angleDeg));
  const flight = (vy + Math.sqrt(vy * vy + 2 * g * height)) / g;
  const rangeFor = (a) => { const x = speed * Math.cos(rad(a)), y = speed * Math.sin(rad(a)); return x * ((y + Math.sqrt(y * y + 2 * g * height)) / g); };
  const optAngle = deg(Math.atan(speed / Math.sqrt(speed * speed + 2 * g * height)));
  const traj = [];
  for (let i = 0; i <= points; i++) { const t = (flight * i) / points; traj.push([round(t, 5), round(vx * t, 5), round(Math.max(0, height + vy * t - 0.5 * g * t * t), 5)]); }
  const vyEnd = vy - g * flight;
  return {
    range: round(vx * flight), timeOfFlight: round(flight), maxHeight: round(height + (vy > 0 ? (vy * vy) / (2 * g) : 0)),
    impactSpeed: round(Math.hypot(vx, vyEnd)), impactAngleDeg: round(deg(Math.atan2(-vyEnd, vx))),
    optimal: { angleDeg: round(optAngle), range: round(rangeFor(optAngle)) },
    at45: { range: round(rangeFor(45)) },
    insight: height > 0 ? 'From an elevated launch point the best angle is below 45 degrees.' : 'From level ground the best angle is exactly 45 degrees.',
    trajectory: traj,
  };
}

// Period via arithmetic-geometric mean: T = 2*pi*sqrt(L/g) / AGM(1, cos(theta0/2))  (exact for any amplitude < 180 deg)
function pendulum({ length, g, amplitudeDeg }) {
  const t0 = 2 * Math.PI * Math.sqrt(length / g);
  let a = 1, b = Math.cos(rad(amplitudeDeg) / 2);
  for (let i = 0; i < 40 && Math.abs(a - b) > 1e-15; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  const t = t0 / a;
  return { smallAnglePeriod: round(t0), exactPeriod: round(t), ratio: round(t / t0), frequencyHz: round(1 / t), massInfluence: 0,
    insight: 'The period does not depend on the mass of the bob; only length, gravity and (slightly) amplitude matter.' };
}

// Closed-form fall time with quadratic drag: t = (vt/g) * acosh(exp(g h / vt^2)), evaluated in a numerically stable way.
function gravityDrop({ height, g, airDensity, objects }) {
  const results = objects.map(o => {
    const k = (airDensity * o.cdA) / (2 * o.massKg);
    let t, vTerm = null, vImpact;
    if (k < 1e-12) { t = Math.sqrt((2 * height) / g); vImpact = g * t; }
    else {
      vTerm = Math.sqrt(g / k);
      const x = (g * height) / (vTerm * vTerm);
      t = (vTerm / g) * (x + Math.log(1 + Math.sqrt(Math.max(0, 1 - Math.exp(-2 * x)))));
      vImpact = vTerm * Math.tanh((g * t) / vTerm);
    }
    return { name: o.name, massKg: o.massKg, fallTime: round(t), impactSpeed: round(vImpact), terminalVelocity: round(vTerm) };
  });
  const times = results.map(r => r.fallTime);
  const spread = Math.max(...times) - Math.min(...times);
  const winner = spread < 1e-3 ? null : results.reduce((a, b) => (a.fallTime <= b.fallTime ? a : b)).name;
  return {
    medium: airDensity > 0 ? 'air' : 'vacuum', results, timeSpread: round(spread, 3), winner,
    verdict: winner ? `${winner} lands first because air resistance matters more for it.` : 'All objects land together: gravity accelerates every mass equally.',
  };
}

function binarySearch({ n, target }) {
  const maxSteps = Math.floor(Math.log2(n)) + 1;
  const out = { n, worstCaseSteps: maxSteps, linearWorstCase: n };
  if (target === undefined) return out;
  let lo = 1, hi = n, steps = [];
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    steps.push({ lo, hi, mid, result: mid === target ? 'found' : mid < target ? 'go right' : 'go left' });
    if (mid === target) break;
    if (mid < target) lo = mid + 1; else hi = mid - 1;
  }
  return { ...out, target, found: target >= 1 && target <= n, stepsTaken: steps.length, trace: steps };
}

module.exports = { orbit, projectile, pendulum, gravityDrop, binarySearch };
