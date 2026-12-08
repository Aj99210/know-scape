'use strict';
// Bayesian Knowledge Tracing: P(student has mastered a concept) updated after every observed success/stuck signal.
const PARAMS = { init: 0.2, transit: 0.15, slip: 0.1, guess: 0.2 };
const MASTERY_THRESHOLD = 0.95;
const clamp = (p) => Math.min(0.999, Math.max(0.001, p));

function update(p, correct, params = PARAMS) {
  const { slip, guess, transit } = params;
  const posterior = correct
    ? (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * guess)
    : (p * slip) / (p * slip + (1 - p) * (1 - guess));
  return clamp(posterior + (1 - posterior) * transit);
}

const label = (p) => (p >= MASTERY_THRESHOLD ? 'mastered' : p >= 0.7 ? 'proficient' : p >= 0.4 ? 'developing' : 'struggling');

module.exports = { update, label, PARAMS, MASTERY_THRESHOLD, INITIAL: PARAMS.init };
