'use strict';
// Concept prerequisite graph: cycle validation, topological order and root-cause analysis for stuck students.
const { CONCEPTS, PREREQS } = require('../store/seed');

function validate(prereqs = PREREQS, concepts = CONCEPTS) {
  const set = new Set(concepts);
  for (const [c, ps] of Object.entries(prereqs)) {
    if (!set.has(c)) throw new Error(`Unknown concept in graph: ${c}`);
    for (const p of ps) if (!set.has(p)) throw new Error(`Unknown prerequisite ${p} of ${c}`);
  }
  topoOrder(prereqs, concepts); // throws on cycles
  return true;
}

// Kahn's algorithm; throws if a cycle exists. Ties are broken by declaration order for stable output.
function topoOrder(prereqs = PREREQS, concepts = CONCEPTS) {
  const indeg = new Map(concepts.map(c => [c, (prereqs[c] || []).length]));
  const queue = concepts.filter(c => indeg.get(c) === 0), order = [];
  while (queue.length) {
    const c = queue.shift(); order.push(c);
    for (const d of concepts) if ((prereqs[d] || []).includes(c)) { indeg.set(d, indeg.get(d) - 1); if (indeg.get(d) === 0) queue.push(d); }
  }
  if (order.length !== concepts.length) throw new Error('Concept graph contains a cycle');
  return order;
}

// Deepest prerequisite that is itself still weak (below threshold). Null when the concept's foundations are fine.
function rootCause(concept, mastery, threshold = 0.5, prereqs = PREREQS, seen = new Set()) {
  if (seen.has(concept)) return null; seen.add(concept);
  let best = null;
  for (const p of prereqs[concept] || []) {
    if ((mastery[p] ?? 0) < threshold) {
      const deeper = rootCause(p, mastery, threshold, prereqs, seen);
      const cand = deeper || p;
      if (!best || (mastery[cand] ?? 0) < (mastery[best] ?? 0)) best = cand;
    }
  }
  return best;
}

const edges = (prereqs = PREREQS) => Object.entries(prereqs).flatMap(([to, froms]) => froms.map(from => ({ from, to })));

validate();
module.exports = { validate, topoOrder, rootCause, edges };
