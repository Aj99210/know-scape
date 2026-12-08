'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { check } = require('../scripts/preflight');

const GOOD_README = `# Demo App
## Vertical
Campus
## Problem identified
x
## Target audience and persona
x
## Proposed solution
x
## Approach and logic
x
## Technology stack
x
## How it works
x
## Running locally and deployment
x
## Assumptions and limitations
x
## Live application
https://demo.example.com
`;
const mk = (files) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-')); for (const [n, c] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), c); } return d; };
const levels = (r) => Object.fromEntries(r.findings.map(f => [f.id, f.level]));

test('preflight: a compliant repo passes every blocking check', () => {
  const r = check(mk({ 'README.md': GOOD_README, '.gitignore': 'node_modules\n.env\n', 'src/a.js': 'console.log(1)' }));
  assert.equal(r.findings.filter(f => f.level === 'fail').length, 0, JSON.stringify(r.findings));
});

test('preflight: catches oversize repo, heavy media, committed .env, secrets and missing gitignore', () => {
  const d = mk({ 'README.md': GOOD_README, 'demo.mp4': 'x', 'src/k.js': `const apiKey = "${'x'.repeat(14)}";`, '.env': 'A=1' });
  fs.writeFileSync(path.join(d, 'big.bin'), Buffer.alloc(11 * 1048576));
  const l = levels(check(d));
  assert.equal(l.size, 'fail'); assert.equal(l['heavy-files'], 'fail'); assert.equal(l.secrets, 'fail'); assert.equal(l['env-file'], 'fail'); assert.equal(l.gitignore, 'fail');
});

test('preflight: README must have every section, a public URL and no placeholders', () => {
  const l1 = levels(check(mk({ 'README.md': '# Only a title\n', '.gitignore': 'node_modules\n.env' })));
  assert.equal(l1.readme, 'fail'); assert.equal(l1['live-url'], 'fail');
  const l2 = levels(check(mk({ 'README.md': GOOD_README + '\n[UPDATE BEFORE SUBMIT: add screenshots]\n', '.gitignore': 'node_modules\n.env' })));
  assert.equal(l2['readme-placeholders'], 'fail');
  const l3 = levels(check(mk({ 'README.md': GOOD_README.replace('https://demo.example.com', 'http://localhost:3000'), '.gitignore': 'node_modules\n.env' })));
  assert.equal(l3['live-url'], 'fail');
  assert.equal(levels(check(mk({ '.gitignore': 'node_modules\n.env' }))).readme, 'fail');
});

test('preflight: in a real git repo it respects .gitignore and enforces ONE branch', () => {
  const d = mk({ 'README.md': GOOD_README, '.gitignore': 'node_modules\n.env\n*.mp4\n', 'demo.mp4': 'x' });
  const g = (...a) => execFileSync('git', a, { cwd: d, stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'add', '-A'); g('-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-q', '-m', 'init');
  let l = levels(check(d)); assert.equal(l['heavy-files'], undefined); assert.equal(l.branches, 'pass');   // ignored mp4 is not counted
  g('branch', 'feature-x');
  l = levels(check(d)); assert.equal(l.branches, 'fail');

  const d2 = mk({ 'README.md': GOOD_README, 'node_modules/pkg/index.js': '1' });          // no .gitignore -> node_modules would be committed
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: d2, stdio: 'ignore' });
  assert.equal(levels(check(d2)).node_modules, 'fail');
});
