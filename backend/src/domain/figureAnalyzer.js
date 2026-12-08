'use strict';
// Offline figure analyser. It does NOT do computer vision: it classifies from the caption (weighted lexicon),
// validates and measures the image file itself (magic bytes, dimensions, resolution), extracts chemistry
// from the caption and balances equations exactly. Every result carries confidence + needs_review flags.
const crypto = require('crypto');
const chem = require('./chem');
const { WORLDS } = require('../store/seed');

const ENGINE = 'local-cv-heuristic-v2';
const LEXICON = {
  reaction: { world: 'flask-reactions', subject: 'Chemistry', w: { acid: 3, base: 3, flask: 2, beaker: 2, reaction: 2, titrat: 3, ph: 3, reagent: 2, precipitate: 2, neutralis: 3, neutraliz: 3, indicator: 2, hcl: 3, naoh: 3, solution: 1, molar: 1, burette: 2, litmus: 2 } },
  gravity: { world: 'gravity-drop', subject: 'Physics', w: { gravity: 3, fall: 3, drop: 2, 'free-fall': 3, freefall: 3, mass: 1, feather: 2, hammer: 2, vacuum: 2, acceleration: 1, galileo: 2 } },
  orbit: { world: 'orbit-lab', subject: 'Physics', w: { orbit: 3, satellite: 3, planet: 2, kepler: 3, escape: 2, moon: 1, ellipse: 2, apogee: 3, perigee: 3, centripetal: 2, newton: 1 } },
  projectile: { world: 'cliff-launch', subject: 'Physics', w: { projectile: 3, trajectory: 3, cliff: 2, launch: 2, angle: 2, range: 1, parabol: 2, throw: 2, cannon: 2 } },
  pendulum: { world: 'pendulum', subject: 'Physics', w: { pendulum: 3, swing: 2, oscillat: 3, bob: 2, period: 2, string: 1, amplitude: 2, harmonic: 2 } },
  algorithm: { world: 'binary-search', subject: 'Computer Science', w: { binary: 3, search: 2, sorted: 2, array: 2, halving: 3, complexity: 2, 'log n': 3, sort: 1, algorithm: 2, index: 1 } },
};
const INTERACTIONS = { reaction: ['add_reagent', 'heat', 'stir', 'measure_pH'], gravity: ['set_gravity', 'drop', 'change_mass', 'toggle_air'], orbit: ['set_speed', 'launch', 'change_gravity'], projectile: ['set_angle', 'set_speed', 'set_height', 'launch'], pendulum: ['set_length', 'set_mass', 'set_amplitude', 'release'], algorithm: ['step', 'change_input', 'change_target'] };
const OBSERVABLES = { reaction: ['pH', 'colour', 'gas', 'heat', 'precipitate'], gravity: ['position', 'velocity', 'fall_time'], orbit: ['position', 'velocity', 'energy', 'eccentricity'], projectile: ['range', 'max_height', 'flight_time'], pendulum: ['period', 'angle', 'energy'], algorithm: ['comparisons', 'index', 'remaining_range'] };
const COMPOUNDS = [
  { re: /\bHCl\b|hydrochloric/i, name: 'HCl', role: 'strong acid', color: '#ffd24a' },
  { re: /\bH2SO4\b|sulphuric|sulfuric/i, name: 'H2SO4', role: 'strong acid', color: '#ffc040' },
  { re: /\bHNO3\b|nitric/i, name: 'HNO3', role: 'strong acid', color: '#ffe070' },
  { re: /\bCH3COOH\b|acetic|ethanoic|vinegar/i, name: 'CH3COOH', role: 'weak acid', color: '#ffe9a0' },
  { re: /\bNaOH\b|sodium hydroxide/i, name: 'NaOH', role: 'strong base', color: '#7fe0ff' },
  { re: /\bKOH\b|potassium hydroxide/i, name: 'KOH', role: 'strong base', color: '#6fd0ff' },
  { re: /\bNH3\b|ammonia/i, name: 'NH3', role: 'weak base', color: '#a0e8ff' },
  { re: /phenolphthalein/i, name: 'phenolphthalein', role: 'indicator', color: '#ff3b8f' },
  { re: /methyl orange/i, name: 'methyl orange', role: 'indicator', color: '#ff9a4a' },
  { re: /litmus/i, name: 'litmus', role: 'indicator', color: '#b070ff' },
  { re: /\bNaCl\b|table salt/i, name: 'NaCl', role: 'salt', color: '#f0e0c4' },
];

// Short keys (<=3 chars, e.g. "ph", "bob") must match a whole word; longer keys match as word prefixes ("titrat" -> "titration").
const matches = (text, key) => new RegExp(`\\b${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${key.length <= 3 ? '\\b' : ''}`).test(text);
const words = (caption) => caption.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ');
const STOPWORDS = new Set('the and for with from that this into over under figure fig diagram shows showing between their there where which what when'.split(' '));
const captionTokens = (caption) => [...new Set(words(caption).split(/\s+/).filter(w => w.length >= 4 && !STOPWORDS.has(w)))];

// Score every lab type from three evidence sources: built-in lexicon, vocabulary learned from teacher corrections,
// and weak visual hints from pixel analysis. Returns ranked candidates plus which evidence was used.
function classify(caption, { learned = {}, visualHints = [] } = {}) {
  const text = words(caption);
  const toks = captionTokens(caption);
  const scores = Object.entries(LEXICON).map(([type, { w }]) => {
    let lexicon = 0, learnedPts = 0, visual = 0; const hits = [];
    for (const [k, wt] of Object.entries(w)) if (matches(text, k)) { lexicon += wt; hits.push(k); }
    for (const t of toks) { const n = learned[type] && learned[type][t]; if (n) { learnedPts += Math.min(n, 3) * 0.75; hits.push(`learned:${t}`); } }
    for (const h of visualHints) if (h.type === type) visual += h.score * 1.5;
    return { type, score: lexicon + learnedPts + visual, textScore: lexicon + learnedPts, visual, hits };
  }).sort((a, b) => b.score - a.score);
  const [top, second] = scores;
  const candidates = scores.filter(x => x.score > 0).slice(0, 3).map(x => ({ type: x.type, score: Math.round(x.score * 100) / 100, world: LEXICON[x.type].world }));
  if (!top || top.score === 0) return { type: 'other', confidence: 0.2, hits: [], runnerUp: null, candidates: [], evidence: 'none' };
  const evidence = Math.min(top.score, 8) / 8, margin = (top.score - (second ? second.score : 0)) / top.score;
  let confidence = 0.25 + 0.4 * evidence + 0.35 * margin;
  const visualOnly = top.textScore === 0;
  if (visualOnly) confidence = Math.min(confidence, 0.5); // pixels alone never justify a confident answer
  return { type: top.type, confidence: Math.round(confidence * 100) / 100, hits: top.hits, runnerUp: second && second.score ? second.type : null, candidates, evidence: visualOnly ? 'visual-only' : top.visual > 0 ? 'text+visual' : 'text' };
}

function findEquation(caption) {
  const m = /([A-Za-z0-9()[\]·.\s+]+?(?:->|→|=>|⟶)[A-Za-z0-9()[\]·.\s+]+)/.exec(caption);
  if (!m) return null;
  const raw = m[1].trim();
  try { return { raw, ...chem.balance(raw), ok: true }; }
  catch (e) { return { raw, ok: false, reason: e.message }; }
}

function analyse({ buffer, image, caption, vision = null, learned = {} }) {
  const warnings = [], needs_review = [];
  const visualHints = vision && vision.status === 'ok' ? vision.hints : [];
  const cls = classify(caption || '', { learned, visualHints });
  const world = WORLDS.find(w => w.id === (LEXICON[cls.type] && LEXICON[cls.type].world));
  const info = image ? {
    mime: image.mime, width: image.width, height: image.height, bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    aspectRatio: Math.round((image.width / image.height) * 100) / 100,
    orientation: image.width === image.height ? 'square' : image.width > image.height ? 'landscape' : 'portrait',
  } : null;

  let confidence = cls.confidence;
  if (!caption) { warnings.push('No caption supplied; classification is a guess. Add a caption for better results.'); needs_review.push({ field: 'type', confidence }); }
  if (info && Math.min(info.width, info.height) < 300) { warnings.push('Low resolution image (<300px); fine details may be lost.'); needs_review.push({ field: 'image_resolution', confidence: 0.5 }); confidence = Math.max(0.1, confidence - 0.1); }
  if (!info && !caption) confidence = 0.1;
  if (vision && vision.status === 'failed') warnings.push('The image passed format checks but its pixels could not be decoded; analysis used the caption only.');
  if (vision && vision.status === 'skipped' && vision.reason === 'too_large_for_pixel_analysis') warnings.push('Image is very large; pixel analysis was skipped (caption-only).');
  if (vision && vision.status === 'ok' && vision.features.inkRatio < 0.002) warnings.push('The image looks blank (almost no content).');
  if (cls.evidence === 'visual-only') { warnings.push('Classification is based on image features only (no caption evidence). Please verify, or correct it via POST /api/figures/:id/override.'); needs_review.push({ field: 'type', confidence: cls.confidence }); }
  if (cls.type === 'other') warnings.push('Unknown diagram type: pick a type manually via POST /api/figures/:id/override. The system learns from your correction.');
  if (cls.type === 'other' && caption) { warnings.push('Could not identify a supported lab type from the caption.'); needs_review.push({ field: 'type', confidence: cls.confidence }); }
  if (cls.runnerUp && cls.confidence < 0.7) needs_review.push({ field: 'type', confidence: cls.confidence, alternative: cls.runnerUp });

  const spec = {
    figure: caption || 'Untitled figure', type: cls.type, subject: world ? world.subject : null, suggestedWorldId: world ? world.id : null,
    confidence: Math.round(confidence * 100) / 100, matchedTerms: cls.hits, candidates: cls.candidates, evidence: cls.evidence,
    vision: vision ? (vision.status === 'ok' ? { status: 'ok', method: vision.method, hints: vision.hints, features: vision.features } : { status: vision.status, reason: vision.reason }) : { status: 'skipped', reason: 'no_image' },
    observables: OBSERVABLES[cls.type] || [], interactions: INTERACTIONS[cls.type] || [],
    image: info, warnings, needs_review, engine: ENGINE, approved_by: null,
  };
  if (cls.type === 'reaction') {
    spec.reagents = COMPOUNDS.filter(c => c.re.test(caption)).map(({ name, role, color }) => ({ name, role, color }));
    const eq = findEquation(caption);
    if (eq) {
      spec.equation = eq.ok ? { input: eq.raw, balanced: eq.balanced, species: [...eq.reactants, ...eq.products] } : { input: eq.raw, balanced: null, error: eq.reason };
      if (!eq.ok) needs_review.push({ field: 'equation', confidence: 0.3 });
    }
    spec.container = { kind: /beaker/i.test(caption) ? 'beaker' : /burette|titrat/i.test(caption) ? 'burette_flask' : 'erlenmeyer_flask' };
  } else spec.container = { kind: cls.type === 'algorithm' ? 'array' : 'open_space' };
  return spec;
}

const TYPES = [...Object.keys(LEXICON), 'other'];

// Teacher correction: re-label a figure and teach the lexicon the caption's vocabulary for that type.
function retype(spec, type) {
  const lex = LEXICON[type];
  const world = lex ? WORLDS.find(w => w.id === lex.world) : null;
  Object.assign(spec, {
    type, subject: world ? world.subject : null, suggestedWorldId: world ? world.id : null, confidence: 1, evidence: 'teacher-corrected',
    observables: OBSERVABLES[type] || [], interactions: INTERACTIONS[type] || [], container: { kind: type === 'algorithm' ? 'array' : type === 'reaction' ? 'erlenmeyer_flask' : 'open_space' },
    needs_review: [], warnings: spec.warnings.filter(w => !/Unknown diagram|Classification is based on image features/.test(w)),
  });
  return spec;
}
function learn(learned, caption, type) {
  if (type === 'other' || !caption) return 0;
  learned[type] = learned[type] || {};
  const toks = captionTokens(caption);
  for (const t of toks) learned[type][t] = Math.min(10, (learned[type][t] || 0) + 1);
  return toks.length;
}

module.exports = { analyse, classify, retype, learn, TYPES, ENGINE };
