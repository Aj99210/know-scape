'use strict';
// Local NLP: TF-IDF + cosine similarity (unigrams and bigrams) to match a student's free-text explanation against
// known misconceptions and correct ideas. No network, no model files.
const { IDEAS } = require('../store/seed');

const STOP = new Set('a an the is are was were be been being of to in on at for and or but so it its this that these those with as by from if then than there their they them he she we you i my your our not no do does did have has had can could would should will just very really also because'.split(' '));
const SYN = { faster: 'fast', quicker: 'fast', quick: 'fast', quickly: 'fast', speedy: 'fast', rapid: 'fast', drop: 'fall', drops: 'fall', fell: 'fall', falls: 'fall', falling: 'fall', land: 'fall', lands: 'fall', landing: 'fall', heavier: 'heavy', heaviest: 'heavy', heavily: 'heavy', lighter: 'light', lightest: 'light', bigger: 'big', larger: 'big', largest: 'big', weight: 'mass', weigh: 'mass', pulls: 'pull', pulling: 'pull', slows: 'slow', slower: 'slow', slowly: 'slow' };

function stem(w) {
  if (SYN[w]) return SYN[w];
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function tokens(text) {
  const words = text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w)).map(stem);
  const out = [...words];
  for (let i = 0; i < words.length - 1; i++) out.push(`${words[i]}_${words[i + 1]}`);
  return out;
}

// Build the index once: every idea is a "document"; IDF is computed across all concepts.
const docs = [];
for (const [concept, { wrong, right }] of Object.entries(IDEAS)) {
  wrong.forEach(text => docs.push({ concept, text, kind: 'misconception', tf: null }));
  right.forEach(text => docs.push({ concept, text, kind: 'correct', tf: null }));
}
const df = new Map();
for (const d of docs) {
  d.toks = tokens(d.text);
  for (const t of new Set(d.toks)) df.set(t, (df.get(t) || 0) + 1);
}
const idf = (t) => Math.log(1 + docs.length / (1 + (df.get(t) || 0))) + 1;
function vector(toks) {
  const v = new Map();
  for (const t of toks) v.set(t, (v.get(t) || 0) + 1);
  let norm = 0;
  for (const [t, c] of v) { const w = (1 + Math.log(c)) * idf(t); v.set(t, w); norm += w * w; }
  return { v, norm: Math.sqrt(norm) };
}
for (const d of docs) d.vec = vector(d.toks);
const cosine = (a, b) => {
  if (!a.norm || !b.norm) return 0;
  let dot = 0;
  const [small, big] = a.v.size < b.v.size ? [a.v, b.v] : [b.v, a.v];
  for (const [t, w] of small) { const o = big.get(t); if (o) dot += w * o; }
  return dot / (a.norm * b.norm);
};

const THRESHOLD = 0.2;

function analyse(concept, text) {
  const toks = tokens(text);
  const unigrams = toks.filter(t => !t.includes('_'));
  if (unigrams.length < 3) return { verdict: 'unclear', score: 0, note: 'Explanation is too short to evaluate. Try a full sentence.' };
  const q = vector(toks);
  let bestWrong = { score: 0 }, bestRight = { score: 0 };
  for (const d of docs) {
    if (d.concept !== concept) continue;
    const score = cosine(q, d.vec);
    if (d.kind === 'misconception' && score > bestWrong.score) bestWrong = { score, text: d.text };
    if (d.kind === 'correct' && score > bestRight.score) bestRight = { score, text: d.text };
  }
  const r = (x) => Math.round(x * 1000) / 1000;
  if (Math.max(bestWrong.score, bestRight.score) < THRESHOLD) return { verdict: 'unclear', score: r(Math.max(bestWrong.score, bestRight.score)), note: 'Could not match this to a known idea for this concept.' };
  if (bestRight.score >= bestWrong.score) return { verdict: 'correct', score: r(bestRight.score), matched: bestRight.text };
  return { verdict: 'misconception', score: r(bestWrong.score), matched: bestWrong.text, correctIdea: IDEAS[concept].right[0] };
}

module.exports = { analyse, tokens, THRESHOLD };
