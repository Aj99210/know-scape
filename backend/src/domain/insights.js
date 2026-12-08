'use strict';
// Rule-based "teaching insights": turns analytics into a short plain-language brief with concrete actions.
function buildReport({ cls, total, cells, predictions, misconceptions, groups, alerts, now = new Date() }) {
  const top = [...cells].sort((a, b) => b.percent - a.percent).slice(0, 3).filter(c => c.percent >= 15);
  const actions = [], lines = [];
  lines.push(`**${cls.name}** - ${total} students. Report generated ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC.`);
  if (top.length) {
    lines.push('', '**Where the class is stuck**');
    for (const c of top) { lines.push(`- ${c.percent}% (${c.stuckStudents} students) on *${c.concept}* at the **${c.step}** step.`); actions.push({ type: 'assign_fix_lab', concept: c.concept, step: c.step, reason: `${c.percent}% of the class is stuck here` }); }
  } else lines.push('', 'No concept currently blocks more than 15% of the class.');
  if (predictions && predictions.total >= 5) {
    const wrong = Object.entries(predictions.breakdown).filter(([k]) => k !== predictions.correctAnswer).sort((a, b) => b[1].percent - a[1].percent)[0];
    if (wrong && wrong[1].percent >= 20) lines.push('', `**Predictions:** ${wrong[1].percent}% chose "${wrong[0]}" for the question "${predictions.question}" (correct: "${predictions.correctAnswer}"). Open the next lesson by confronting this.`);
  }
  if (misconceptions.length) { lines.push('', '**Misconceptions heard in student explanations**'); for (const m of misconceptions.slice(0, 3)) lines.push(`- "${m.misconception}" (${m.students} student${m.students > 1 ? 's' : ''}, ${m.concept})`); }
  if (groups.k > 1) {
    lines.push('', '**Suggested groups**');
    for (const g of groups.groups) { lines.push(`- ${g.label}: ${g.students.length} students, weakest on *${g.weakestConcept}*.`); if (g.label === 'needs support') actions.push({ type: 'small_group', concept: g.weakestConcept, students: g.students.map(s => s.name), reason: 'lowest mastery cluster' }); }
  }
  if (alerts.length) { lines.push('', '**Recent spikes**'); for (const a of alerts.slice(0, 3)) lines.push(`- ${a.count} students got stuck on *${a.concept}* (${a.step}) within a minute at ${a.at.slice(11, 16)} UTC.`); }
  return { markdown: lines.join('\n'), actions };
}
module.exports = { buildReport };
