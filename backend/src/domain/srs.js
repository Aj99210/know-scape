'use strict';
// SM-2 spaced repetition: schedules when a student should retest a concept. Lapses are due immediately.
const DAY = 24 * 3600 * 1000;
const fresh = (now) => ({ ease: 2.5, interval: 0, reps: 0, lapses: 0, due: now });

function update(card, correct, now = Date.now()) {
  const q = correct ? 4 : 1;                       // SM-2 quality 0..5
  let { ease, interval, reps, lapses } = card;
  if (q < 3) { reps = 0; interval = 0; lapses += 1; }
  else { reps += 1; interval = reps === 1 ? 1 : reps === 2 ? 6 : Math.round(interval * ease); }
  ease = Math.max(1.3, ease + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  return { ease: Math.round(ease * 1000) / 1000, interval, reps, lapses, due: now + interval * DAY };
}

function queue(cards, now = Date.now()) {
  const rows = Object.entries(cards || {}).map(([concept, c]) => ({ concept, dueAt: new Date(c.due).toISOString(), intervalDays: c.interval, repetitions: c.reps, lapses: c.lapses, ease: c.ease, dueInDays: Math.round(((c.due - now) / DAY) * 100) / 100 }));
  return { due: rows.filter(r => r.dueInDays <= 0).sort((a, b) => a.dueInDays - b.dueInDays), upcoming: rows.filter(r => r.dueInDays > 0).sort((a, b) => a.dueInDays - b.dueInDays) };
}

module.exports = { update, queue, fresh, DAY };
