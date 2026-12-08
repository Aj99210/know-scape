'use strict';
process.env.NODE_ENV = 'test';
process.env.TEACHER_PASSWORD = require('crypto').randomBytes(14).toString('base64url');
const fs = require('fs'); const os = require('os'); const path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-'));
const file = path.join(dir, 'db.json');
process.env.DB_FILE = file;
const { test } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/store/db');

test('persists, backs up, recovers from corruption and quarantines bad files', async () => {
  let st = await db.init();
  st.classes.push({ id: 'X1', name: 'Persisted', ownerId: 'tch_seed', joinCode: db.newJoinCode(), createdAt: 'now' });
  db.flush();
  assert.ok(fs.existsSync(file));
  st.classes[0].name = 'Second write'; db.flush();            // creates .bak of the previous good file
  assert.ok(fs.existsSync(file + '.bak'));

  // simulate restart: new module instance reads the file
  delete require.cache[require.resolve('../src/store/db')];
  const fresh = require('../src/store/db');
  const loaded = await fresh.init();
  assert.ok(loaded.classes.some(c => c.id === 'X1'));

  // corrupt main file -> recovered from .bak
  fs.writeFileSync(file, '{ truncated json');
  delete require.cache[require.resolve('../src/store/db')];
  const rec = await require('../src/store/db').init();
  assert.ok(rec.classes.some(c => c.id === 'X1'));
  assert.ok(fs.readdirSync(dir).some(f => f.includes('.corrupt-')));

  // both corrupt -> fresh seed, nothing crashes
  fs.writeFileSync(file, 'x'); fs.writeFileSync(file + '.bak', 'y');
  delete require.cache[require.resolve('../src/store/db')];
  const seeded = await require('../src/store/db').init();
  assert.equal(seeded.classes[0].id, 'PHY-11B');
});

test('old schema versions are migrated forward', async () => {
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, teachers: [], classes: [], students: [], events: [], stuck: {}, mastery: {}, predictions: [], assignments: [], figures: [] }));
  try { fs.unlinkSync(file + '.bak'); } catch { /* none */ }
  delete require.cache[require.resolve('../src/store/db')];
  const m = await require('../src/store/db').init();
  assert.equal(m.schemaVersion, 4); assert.deepEqual(m.revoked, {}); assert.deepEqual(m.learned, {}); assert.deepEqual(m.reviews, {}); assert.deepEqual(m.alerts, []);
});
