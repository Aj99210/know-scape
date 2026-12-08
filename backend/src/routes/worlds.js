'use strict';
const { createRouter } = require('../lib/router');
const { s } = require('../lib/schema');
const { notFound } = require('../lib/errors');
const { WORLDS, CONCEPTS } = require('../store/seed');
const graph = require('../domain/graph');

const api = createRouter('/api/worlds', 'Atlas');
const strip = ({ prediction, ...w }) => ({ ...w, hasPrediction: !!prediction });

api.get('/', {
  summary: 'List/search worlds (supports ETag/304)', auth: 'none', etag: true, cache: 'public, max-age=60',
  query: s.object({
    subject: s.string({ max: 40 }).opt(), q: s.string({ max: 60 }).opt(), difficulty: s.number({ int: true, min: 1, max: 5 }).opt(),
    limit: s.number({ int: true, min: 1, max: 50 }).def(20), offset: s.number({ int: true, min: 0, max: 1000 }).def(0),
  }),
}, (req) => {
  const { subject, q, difficulty, limit, offset } = req.valid.query;
  let list = WORLDS;
  if (subject) list = list.filter(w => w.subject.toLowerCase() === subject.toLowerCase());
  if (difficulty) list = list.filter(w => w.difficulty === difficulty);
  if (q) { const n = q.toLowerCase(); list = list.filter(w => [w.title, w.summary, w.concept, w.subject, ...w.tags].join(' ').toLowerCase().includes(n)); }
  return { total: list.length, limit, offset, worlds: list.slice(offset, offset + limit).map(strip) };
});

api.get('/subjects', { summary: 'Subjects with world counts', auth: 'none', etag: true, cache: 'public, max-age=300' }, () => {
  const counts = {};
  for (const w of WORLDS) counts[w.subject] = (counts[w.subject] || 0) + 1;
  return { subjects: Object.entries(counts).map(([name, worlds]) => ({ name, worlds })) };
});

api.get('/graph', { summary: 'Concept prerequisite graph (nodes, edges, learning order)', auth: 'none', etag: true, cache: 'public, max-age=300' }, () => ({
  nodes: CONCEPTS.map(c => ({ concept: c, worldId: WORLDS.find(w => w.concept === c).id })), edges: graph.edges(), learningOrder: graph.topoOrder(),
}));

api.get('/:id', { summary: 'One world, including its prediction question', auth: 'none', etag: true, cache: 'public, max-age=60' }, (req) => {
  const w = WORLDS.find(x => x.id === req.params.id);
  if (!w) throw notFound('World not found');
  const { prediction, ...rest } = w;
  // The correct answer is deliberately not exposed to clients.
  return { ...rest, prediction: prediction ? { question: prediction.question, options: prediction.options } : null };
});

module.exports = api.router;
