'use strict';
const WORLDS = [
  { id: 'gravity-drop', subject: 'Physics', title: 'Gravity Drop', concept: 'Gravity ignores mass', difficulty: 1,
    summary: 'Drop a bowling ball and a feather. Change gravity and watch both.', tags: ['gravity', 'free fall'],
    prediction: { question: 'A bowling ball and a tennis ball are dropped together in a vacuum. Which lands first?', options: ['heavy', 'same', 'light'], correct: 'same' } },
  { id: 'orbit-lab', subject: 'Physics', title: 'Orbit Lab', concept: 'Orbital speed', difficulty: 3,
    summary: 'Launch a satellite and tune its speed against gravity.', tags: ['orbit', 'gravity'],
    prediction: { question: 'A satellite is launched sideways at 85% of circular speed. What path does it follow?', options: ['circle', 'ellipse', 'escape'], correct: 'ellipse' } },
  { id: 'cliff-launch', subject: 'Physics', title: 'Cliff Launch', concept: 'Projectile angle', difficulty: 2,
    summary: 'Find the best launch angle from different heights.', tags: ['projectile', 'angle'],
    prediction: { question: 'Throwing from a tall cliff, the longest range needs an angle that is...', options: ['below45', '45', 'above45'], correct: 'below45' } },
  { id: 'pendulum', subject: 'Physics', title: 'Pendulum Period', concept: 'Pendulum period', difficulty: 2,
    summary: 'Change length and mass. See what really sets the period.', tags: ['pendulum', 'oscillation'],
    prediction: { question: 'A heavier bob on the same string swings with a period that is...', options: ['shorter', 'same', 'longer'], correct: 'same' } },
  { id: 'binary-search', subject: 'Computer Science', title: 'Binary Search Stairs', concept: 'Binary search steps', difficulty: 2,
    summary: 'Climb the stairs and count how few steps halving takes.', tags: ['algorithms', 'search'],
    prediction: { question: 'Worst-case steps to binary search 1000 sorted items?', options: ['10', '500', '1000'], correct: '10' } },
  { id: 'flask-reactions', subject: 'Chemistry', title: 'Reactions in a Flask', concept: 'Neutralisation', difficulty: 2,
    summary: 'Add acid and base, measure pH, watch the colour change.', tags: ['acid', 'base', 'pH'],
    prediction: { question: 'Equal moles of strong acid and strong base are mixed. The pH is...', options: ['below7', '7', 'above7'], correct: '7' } },
];
const CONCEPTS = WORLDS.map(w => w.concept);
// Concept prerequisite DAG: a concept builds on the listed ones (validated for cycles at load time).
const PREREQS = {
  'Gravity ignores mass': [],
  'Orbital speed': ['Gravity ignores mass'],
  'Projectile angle': ['Gravity ignores mass'],
  'Pendulum period': ['Gravity ignores mass'],
  'Binary search steps': [],
  'Neutralisation': [],
};
const STEPS = ['Predict', 'Run', 'Change', 'Explain', 'Transfer', 'Retest'];

// Wrong ideas students commonly hold, plus the correct idea, per concept (used by the explanation matcher).
const IDEAS = {
  'Gravity ignores mass': {
    wrong: ['Heavier things have more gravity pulling on them, so they land first.', 'The bowling ball pushes harder on the air, so it must fall faster.', 'Light things float a bit, so they can never beat a heavy ball.'],
    right: ['Without air resistance every object falls with the same acceleration, whatever its mass, so they land together.'],
  },
  'Orbital speed': {
    wrong: ['A planet needs fuel to keep moving, otherwise it slows down.', 'Closer orbits are slower because gravity is stronger there.', 'Speed up and the satellite flies off in a straight line at once.'],
    right: ['A satellite is always falling toward the planet but moves sideways fast enough to keep missing it; closer orbits are faster.'],
  },
  'Projectile angle': {
    wrong: ['45 degrees is best even when the cliff is high.', 'A harder throw falls faster, so it lands sooner.', 'At the top of the arc the object stops, so there is no speed there.'],
    right: ['Horizontal speed stays constant while gravity changes only the vertical motion; from a height the best angle is below 45 degrees.'],
  },
  'Pendulum period': {
    wrong: ['A heavier bob swings faster.', 'A bigger swing angle always takes much longer.'],
    right: ['The period depends on the string length and gravity, not on the mass of the bob.'],
  },
  'Binary search steps': {
    wrong: ['You must check every item once.', 'Halving only works when the list is short.'],
    right: ['Each comparison halves the remaining items, so the number of steps grows like log base two of n and the list must be sorted.'],
  },
  'Neutralisation': {
    wrong: ['Mixing acid and base always gives pH 7.', 'More acid always means a stronger reaction.'],
    right: ['A strong acid and strong base in equal moles give pH 7, but a weak acid or base leaves the solution slightly basic or acidic.'],
  },
};

// Simulated cohort so a fresh demo dashboard is not empty. Always flagged `simulated` in API output.
function baselineStuck() {
  const out = {};
  CONCEPTS.forEach((c, ci) => STEPS.forEach((st, si) => { out[`${c}|${st}`] = 2 + ((ci * 5 + si * 3) % 6); }));
  out['Orbital speed|Change'] = 19;
  out['Gravity ignores mass|Predict'] = 26;
  out['Projectile angle|Explain'] = 14;
  return out;
}

module.exports = { WORLDS, CONCEPTS, STEPS, IDEAS, PREREQS, baselineStuck };
