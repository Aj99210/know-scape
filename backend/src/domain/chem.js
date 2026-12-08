'use strict';
// Chemistry engine: formula parser, exact equation balancer (rational Gaussian elimination), pH solver, titration curves.
const { unprocessable } = require('../lib/errors');

const ELEMENTS = new Set(('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' '));
const MASS = { H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999, F: 18.998, Ne: 20.18, Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974, S: 32.06, Cl: 35.45, Ar: 39.948, K: 39.098, Ca: 40.078, Ti: 47.867, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693, Cu: 63.546, Zn: 65.38, Br: 79.904, Ag: 107.87, Sn: 118.71, I: 126.9, Ba: 137.33, Au: 196.97, Hg: 200.59, Pb: 207.2 };
const MAX_DEPTH = 6, MAX_COUNT = 1000, MAX_LEN = 80;

function addInto(target, src, mult = 1) { for (const [k, v] of Object.entries(src)) target[k] = (target[k] || 0) + v * mult; }

function parseGroup(str, start, depth, closer) {
  if (depth > MAX_DEPTH) throw unprocessable('Formula is nested too deeply');
  const counts = {};
  let i = start;
  const readNum = () => {
    let j = i; while (j < str.length && str[j] >= '0' && str[j] <= '9') j++;
    if (j === i) return 1;
    const n = Number(str.slice(i, j)); i = j;
    if (n < 1 || n > MAX_COUNT) throw unprocessable(`Subscript ${n} is out of range (1-${MAX_COUNT})`);
    return n;
  };
  while (i < str.length) {
    const ch = str[i];
    if (ch === '(' || ch === '[') {
      const inner = parseGroup(str, i + 1, depth + 1, ch === '(' ? ')' : ']');
      i = inner.i; addInto(counts, inner.counts, readNum());
    } else if (ch === ')' || ch === ']') {
      if (ch !== closer) throw unprocessable(`Unbalanced bracket in formula`);
      return { counts, i: i + 1 };
    } else if (ch >= 'A' && ch <= 'Z') {
      const two = ch + (str[i + 1] || '');
      let sym = ch;
      if (/^[A-Z][a-z]$/.test(two) && ELEMENTS.has(two)) sym = two;
      if (!ELEMENTS.has(sym)) throw unprocessable(`Unknown element "${two.length === 2 && /[a-z]/.test(two[1]) ? two : ch}"`);
      i += sym.length;
      addInto(counts, { [sym]: 1 }, readNum());
    } else throw unprocessable(`Unexpected character "${ch}" in formula (charges/ions are not supported)`);
    if (counts && Object.values(counts).some(v => v > 1e6)) throw unprocessable('Formula is too large');
  }
  if (closer) throw unprocessable('Unbalanced bracket in formula');
  return { counts, i };
}

function parseFormula(input) {
  const f = String(input).replace(/\s+/g, '').replace(/[·•]/g, '.');
  if (!f) throw unprocessable('Empty formula');
  if (f.length > MAX_LEN) throw unprocessable('Formula is too long');
  const total = {};
  for (const part of f.split('.')) {
    const m = /^(\d*)(.*)$/.exec(part);
    const mult = m[1] ? Number(m[1]) : 1;
    if (!m[2]) throw unprocessable('Malformed hydrate notation');
    addInto(total, parseGroup(m[2], 0, 0, null).counts, mult);
  }
  return total;
}

const molarMass = (counts) => {
  let sum = 0;
  for (const [el, n] of Object.entries(counts)) { if (!(el in MASS)) return null; sum += MASS[el] * n; }
  return Math.round(sum * 1000) / 1000;
};

// ---- exact rational arithmetic ----
const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
const fr = (n, d = 1n) => { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return { n: n / g, d: d / g }; };
const sub = (a, b) => fr(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a, b) => fr(a.n * b.n, a.d * b.d);
const div = (a, b) => fr(a.n * b.d, a.d * b.n);
const isZero = (a) => a.n === 0n;

function nullspace(matrix, cols) {
  const m = matrix.map(r => r.map(x => fr(BigInt(x))));
  const pivots = [];
  let row = 0;
  for (let c = 0; c < cols && row < m.length; c++) {
    let p = row; while (p < m.length && isZero(m[p][c])) p++;
    if (p === m.length) continue;
    [m[row], m[p]] = [m[p], m[row]];
    const pv = m[row][c];
    m[row] = m[row].map(x => div(x, pv));
    for (let r = 0; r < m.length; r++) if (r !== row && !isZero(m[r][c])) { const f = m[r][c]; m[r] = m[r].map((x, k) => sub(x, mul(f, m[row][k]))); }
    pivots.push(c); row++;
  }
  const free = [...Array(cols).keys()].filter(c => !pivots.includes(c));
  return { m, pivots, free };
}

function parseEquation(text) {
  const t = String(text).trim();
  if (t.length > 300) throw unprocessable('Equation is too long');
  const parts = t.split(/<->|<=>|⇌|->|=>|→|⟶|=/);
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw unprocessable('Equation must contain exactly one arrow (->) with species on both sides');
  const side = (x) => x.split('+').map(sp => sp.trim().replace(/^\d+\s*/, '')).filter(Boolean);
  const reactants = side(parts[0]), products = side(parts[1]);
  if (!reactants.length || !products.length || reactants.length + products.length > 12) throw unprocessable('Equation must have 1-12 species in total');
  return { reactants, products };
}

function balance(text) {
  const { reactants, products } = parseEquation(text);
  const species = [...reactants, ...products];
  const parsed = species.map(parseFormula);
  const elements = [...new Set(parsed.flatMap(p => Object.keys(p)))];
  const left = new Set(parsed.slice(0, reactants.length).flatMap(p => Object.keys(p)));
  const right = new Set(parsed.slice(reactants.length).flatMap(p => Object.keys(p)));
  for (const el of elements) if (!left.has(el) || !right.has(el)) throw unprocessable(`Element ${el} appears on only one side, so the equation cannot be balanced`);

  const matrix = elements.map(el => parsed.map((p, j) => (p[el] || 0) * (j < reactants.length ? 1 : -1)));
  const { m, pivots, free } = nullspace(matrix, species.length);
  if (free.length === 0) throw unprocessable('No non-trivial balanced solution exists for this equation');
  if (free.length > 1) throw unprocessable('Equation is under-determined: several independent balanced forms exist', { degreesOfFreedom: free.length });

  const f = free[0];
  const vec = Array(species.length).fill(null);
  vec[f] = fr(1n);
  pivots.forEach((pc, r) => { vec[pc] = fr(-m[r][f].n, m[r][f].d); });
  let lcm = 1n;
  for (const x of vec) lcm = (lcm * x.d) / gcd(lcm, x.d);
  let ints = vec.map(x => (x.n * lcm) / x.d);
  if (ints.some(x => x < 0n) && ints.every(x => x <= 0n)) ints = ints.map(x => -x);
  if (ints.some(x => x <= 0n)) throw unprocessable('No balanced solution with positive coefficients exists (reaction is not valid as written)');
  const g = ints.reduce((a, b) => gcd(a, b));
  const coeffs = ints.map(x => Number(x / g));
  if (coeffs.some(c => c > 1e6)) throw unprocessable('Coefficients are too large');

  // Defensive invariant: the integer solution must conserve every element exactly.
  for (const el of elements) {
    const l = parsed.slice(0, reactants.length).reduce((a, p, i) => a + coeffs[i] * (p[el] || 0), 0);
    const r = parsed.slice(reactants.length).reduce((a, p, i) => a + coeffs[reactants.length + i] * (p[el] || 0), 0);
    if (l !== r) throw new Error(`internal: balance invariant violated for ${el}`);
  }
  const fmt = (list, offset) => list.map((sp, i) => `${coeffs[offset + i] === 1 ? '' : coeffs[offset + i]}${sp}`).join(' + ');
  const detail = (list, offset) => list.map((sp, i) => ({ formula: sp, coefficient: coeffs[offset + i], elements: parsed[offset + i], molarMass: molarMass(parsed[offset + i]) }));
  return {
    balanced: `${fmt(reactants, 0)} -> ${fmt(products, reactants.length)}`,
    reactants: detail(reactants, 0), products: detail(products, reactants.length),
    atomsPerSide: Object.fromEntries(elements.map(el => [el, reactants.reduce((a, _, i) => a + coeffs[i] * (parsed[i][el] || 0), 0)])),
  };
}

// ---- pH ----
const KW = 1e-14;
function solvePH({ acid, base }) {
  const va = acid.volumeMl / 1000, vb = base.volumeMl / 1000, vt = va + vb;
  if (vt <= 0) throw unprocessable('Total volume must be greater than zero');
  const ca = (acid.molarity * va) / vt, cb = (base.molarity * vb) / vt;
  const strongAnion = acid.strength === 'strong' ? ca : 0, weakAcid = acid.strength === 'weak' ? ca : 0;
  const strongCation = base.strength === 'strong' ? cb : 0, weakBase = base.strength === 'weak' ? cb : 0;
  const Ka = acid.ka || 1e-5, KaBH = KW / (base.kb || 1e-5);
  // Charge balance f(h)=0 is strictly increasing in h => safe bisection in log space.
  const f = (h) => h + strongCation + weakBase * h / (h + KaBH) - KW / h - strongAnion - weakAcid * Ka / (Ka + h);
  let lo = -16, hi = 2;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (f(10 ** mid) > 0) hi = mid; else lo = mid; }
  return -((lo + hi) / 2);
}

const indicatorsAt = (pH) => [
  { name: 'methyl orange', color: pH < 3.1 ? 'red' : pH < 4.4 ? 'orange' : 'yellow' },
  { name: 'bromothymol blue', color: pH < 6 ? 'yellow' : pH <= 7.6 ? 'green' : 'blue' },
  { name: 'phenolphthalein', color: pH < 8.2 ? 'colourless' : 'pink' },
];
const r3 = (x) => Math.round(x * 1000) / 1000;

function neutralisation(input) {
  const pH = solvePH(input);
  const nA = input.acid.molarity * input.acid.volumeMl / 1000, nB = input.base.molarity * input.base.volumeMl / 1000;
  const ratio = nB === 0 ? null : nA / nB;
  const state = nB === 0 ? 'no base added' : Math.abs(nA - nB) / Math.max(nA, nB) < 1e-9 ? 'equivalence point' : nA > nB ? 'excess acid' : 'excess base';
  return { pH: r3(pH), pOH: r3(14 - pH), nature: pH < 6.95 ? 'acidic' : pH > 7.05 ? 'basic' : 'neutral', molesAcid: nA, molesBase: nB, acidToBaseRatio: ratio, state, indicators: indicatorsAt(pH) };
}

function titrationCurve({ acid, base, points }) {
  const veq = (acid.molarity * acid.volumeMl) / base.molarity; // mL of base to reach equivalence
  const out = [];
  for (let i = 0; i <= points; i++) {
    const vb = (2 * veq * i) / points;
    out.push({ baseMl: r3(vb), pH: r3(solvePH({ acid, base: { ...base, volumeMl: vb } })) });
  }
  const eq = r3(solvePH({ acid, base: { ...base, volumeMl: veq } }));
  return { equivalence: { baseMl: r3(veq), pH: eq }, points: out };
}

module.exports = { parseFormula, balance, parseEquation, neutralisation, titrationCurve, solvePH, molarMass, ELEMENTS };
