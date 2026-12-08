#!/usr/bin/env node
'use strict';
// Pre-submission checker for the Hack2skill rules: repo < 10 MB, one branch, no secrets/credentials,
// no heavy or private files, .gitignore in place, README has every required section and no placeholders.
//   npm run preflight            (run from backend/ or the repo root; optionally pass the repo root path)
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const LIMIT = 10 * 1024 * 1024, WARN = 8 * 1024 * 1024;
const SKIP = new Set(['node_modules', '.git', 'coverage', 'data']);
const HEAVY_EXT = new Set(['.mp4', '.mov', '.avi', '.mkv', '.pptx', '.ppt', '.zip', '.rar', '.7z', '.psd', '.iso']);
const SECRET_PATTERNS = [
  [/-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, 'private key'], [/AKIA[0-9A-Z]{16}/, 'AWS access key'], [/\bsk-[A-Za-z0-9_-]{20,}/, 'API secret key (sk-...)'],
  [/\bghp_[A-Za-z0-9]{30,}/, 'GitHub token'], [/\bxox[baprs]-[A-Za-z0-9-]{10,}/, 'Slack token'], [/AIza[0-9A-Za-z_-]{35}/, 'Google API key'],
  [/(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*['"][^'"\s]{8,}['"]/i, 'hard-coded credential assignment'],
];
const README_SECTIONS = [
  ['project title', /^#\s+\S/m], ['chosen vertical (Campus/Industries)', /vertical/i], ['problem identified', /problem/i], ['target audience', /audience|persona/i],
  ['proposed solution', /solution/i], ['approach and logic', /approach|logic|workflow|decision/i], ['technology stack', /tech(nology)?\s+stack|built with/i],
  ['how it works / features', /how it works|features|usage/i], ['running locally / deployment', /run(ning)?\s+locally|deploy|getting started|setup/i], ['assumptions and limitations', /assumption|limitation/i], ['live application link', /live/i],
];
const PLACEHOLDER = /\[(UPDATE|LIVE_APP_URL|API_URL)[^\]]*\]|\bTODO\b|lorem ipsum/i;

const git = (root, args) => { try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out); else if (e.isFile()) out.push(full);
  }
  return out;
}
// What would be committed: tracked + untracked-but-not-ignored (respects .gitignore). Falls back to a directory walk.
function files(root) {
  const listed = git(root, ['ls-files', '--cached', '--others', '--exclude-standard']);
  if (listed !== null) return { list: listed.split('\n').filter(Boolean).map(f => path.join(root, f)).filter(f => fs.existsSync(f) && fs.statSync(f).isFile()), viaGit: true };
  return { list: walk(root), viaGit: false };
}
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';

function check(root) {
  const out = [], add = (level, id, msg) => out.push({ level, id, msg });
  const { list, viaGit } = files(root);
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');

  // 1) size
  const sizes = list.map(f => [f, fs.statSync(f).size]).sort((a, b) => b[1] - a[1]), total = sizes.reduce((a, [, s]) => a + s, 0);
  const top = sizes.slice(0, 3).map(([f, s]) => `${rel(f)} (${mb(s)})`).join(', ');
  if (total > LIMIT) add('fail', 'size', `Repository is ${mb(total)}, over the 10 MB limit. Largest: ${top}`);
  else if (total > WARN) add('warn', 'size', `Repository is ${mb(total)}, close to the 10 MB limit. Largest: ${top}`);
  else add('pass', 'size', `Repository is ${mb(total)} (limit 10 MB)`);

  // 2) heavy / private / dependency folders
  const heavy = list.filter(f => HEAVY_EXT.has(path.extname(f).toLowerCase()));
  if (heavy.length) add('fail', 'heavy-files', `Do not commit: ${heavy.map(rel).join(', ')}. Host videos/slides elsewhere and link them in the README.`);
  const nm = list.filter(f => rel(f).split('/').includes('node_modules'));
  if (nm.length) add('fail', 'node_modules', `node_modules is included (${nm.length} files). Add it to .gitignore.`);
  const big = sizes.filter(([f, s]) => s > 2 * 1048576 && !HEAVY_EXT.has(path.extname(f).toLowerCase()));
  if (big.length) add('warn', 'large-files', `Files over 2 MB: ${big.map(([f, s]) => `${rel(f)} (${mb(s)})`).join(', ')}`);

  // 3) secrets
  const envFiles = list.filter(f => /^\.env(\..+)?$/.test(path.basename(f)) && !/\.example$|\.sample$/.test(path.basename(f)));
  if (envFiles.length) add('fail', 'env-file', `Environment file would be committed: ${envFiles.map(rel).join(', ')}`);
  const hits = [];
  for (const f of list) {
    const r = rel(f);
    if (/\.md$|\.example$|package-lock\.json$|\.(png|jpe?g|gif|webp|ico|woff2?|pdf)$/i.test(r) || fs.statSync(f).size > 1048576) continue;
    const text = fs.readFileSync(f, 'utf8');
    for (const [re, label] of SECRET_PATTERNS) { const m = re.exec(text); if (m) { hits.push(`${r}: ${label}`); break; } }
  }
  if (hits.length) add('fail', 'secrets', `Possible secrets: ${hits.join('; ')}`); else add('pass', 'secrets', 'No secrets or credential patterns found in source files');

  // 4) .gitignore
  const gi = path.join(root, '.gitignore');
  if (!fs.existsSync(gi)) add('fail', 'gitignore', 'No .gitignore at the repository root');
  else { const t = fs.readFileSync(gi, 'utf8'); const miss = ['node_modules', '.env'].filter(k => !t.includes(k)); miss.length ? add('fail', 'gitignore', `.gitignore does not cover: ${miss.join(', ')}`) : add('pass', 'gitignore', '.gitignore covers node_modules and .env'); }

  // 5) branches (only meaningful inside a git repository)
  if (viaGit) {
    const raw = git(root, ['branch', '-a', '--format=%(refname:short)']) || '';
    const names = raw.split('\n').map(s => s.trim()).filter(n => n && n !== 'origin' && !/\/HEAD$/.test(n) && !/^\(HEAD/.test(n));
    const logical = new Set(names.map(n => n.replace(/^origin\//, '')));
    logical.size > 1 ? add('fail', 'branches', `Found ${logical.size} branches (${[...logical].join(', ')}). Only ONE is allowed.`) : add('pass', 'branches', `Single branch: ${[...logical][0] || '(none yet)'}`);
  } else add('warn', 'branches', 'Not a git repository here, so the branch count was not checked');

  // 6) README
  const readme = ['README.md', 'readme.md', 'Readme.md'].map(n => path.join(root, n)).find(fs.existsSync);
  if (!readme) add('fail', 'readme', 'No README.md at the repository root');
  else {
    const text = fs.readFileSync(readme, 'utf8');
    const missing = README_SECTIONS.filter(([, re]) => !re.test(text)).map(([n]) => n);
    if (missing.length) add('fail', 'readme', `README is missing: ${missing.join(', ')}`);
    if (PLACEHOLDER.test(text)) add('fail', 'readme-placeholders', 'README still contains placeholders ([UPDATE...], [LIVE_APP_URL], [API_URL], TODO). Fill them in.');
    if (!/https?:\/\/(?!localhost|127\.)[^\s)>\]]+/.test(text)) add('fail', 'live-url', 'README has no public (non-localhost) URL for the live application');
    if (!missing.length && !PLACEHOLDER.test(text)) add('pass', 'readme', 'README has every required section and no placeholders');
  }
  return { findings: out, totalBytes: total, fileCount: list.length };
}

module.exports = { check };

if (require.main === module) {
  const arg = process.argv[2];
  const top = git(process.cwd(), ['rev-parse', '--show-toplevel']);
  const root = path.resolve(arg || top || (path.basename(process.cwd()) === 'backend' ? path.join(process.cwd(), '..') : process.cwd()));
  const { findings, fileCount } = check(root);
  console.log(`KNOWSCAPE preflight for ${root} (${fileCount} files)\n`);
  const icon = { pass: 'PASS', warn: 'WARN', fail: 'FAIL' };
  for (const f of findings) console.log(`  [${icon[f.level]}] ${f.id.padEnd(20)} ${f.msg}`);
  const fails = findings.filter(f => f.level === 'fail').length;
  console.log(fails ? `\n${fails} blocking issue(s). Fix them before submitting.` : '\nAll blocking checks passed. Remember to test the LIVE URL and submit before 2:00 PM.');
  process.exit(fails ? 1 : 0);
}
