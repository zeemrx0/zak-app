/**
 * ship-kit.cjs integration — install, idempotency, drift, update-available,
 * recreate, and kit overlay, driven through the real CLI in a sandbox.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { sandbox, ship, installed, lockKey, readLock, sha, cleanup } = require('./helpers/ship-sandbox.cjs');

const KIT_VERSION = '';
const MANAGED = 'rules/z-decision-and-delegation.md';

test('fresh install writes the .claude tree + a valid lock, without Luna skills', () => {
  const t = sandbox();
  try {
    const r = ship(t, ['--kit', 'general,unity']);
    assert.equal(r.code, 0, r.out);
    for (const rel of ['rules/z-decision-and-delegation.md', 'rules/z-unity-core.md', 'rules/z-unity-code-conventions.md',
      'skills/z-unity-code-conventions/SKILL.md', 'skills/z-unity-code-conventions/references/animator-driving.md', 'zak-lock-z-agent-kit.json']) {
      assert.ok(fs.existsSync(installed(t, rel)), `missing ${rel}`);
    }
    assert.ok(!fs.existsSync(installed(t, 'skills/z-luna-build-check')), 'luna skill absent from default install');
    assert.ok(!fs.existsSync(installed(t, 'skills/z-luna-code-review')), 'luna review skill absent from default install');
    const lock = readLock(t);
    assert.equal(lock.lockVersion, 3);
    assert.equal(lock.source, 'z-agent-kit');
    assert.deepEqual(lock.kits, ['general', 'unity']);
    assert.equal(lock.kitVersion, KIT_VERSION);
    assert.equal(Object.keys(lock.files).filter((rel) => rel.includes('z-luna-')).length, 0, 'no luna lock entries');
  } finally { cleanup(t); }
});

test('re-install on unchanged source+target is a byte-identical no-op', () => {
  const t = sandbox();
  try {
    ship(t);
    const first = fs.readFileSync(installed(t, 'zak-lock-z-agent-kit.json'));
    const mtime = fs.statSync(installed(t, MANAGED)).mtimeMs;
    const r = ship(t);
    assert.equal(r.code, 0);
    assert.deepEqual(fs.readFileSync(installed(t, 'zak-lock-z-agent-kit.json')), first, 'lock must be byte-identical');
    assert.equal(fs.statSync(installed(t, MANAGED)).mtimeMs, mtime, 'unchanged file must not be rewritten');
  } finally { cleanup(t); }
});

test('--check reports drift on a hand-edited file (exit 2), 0 in sync', () => {
  const t = sandbox();
  try {
    ship(t);
    assert.equal(ship(t, ['--check']).code, 0);
    fs.appendFileSync(installed(t, MANAGED), '\nUSER EDIT\n');
    const r = ship(t, ['--check']);
    assert.equal(r.code, 2);
    assert.match(r.out, /z-decision-and-delegation\.md/);
  } finally { cleanup(t); }
});

test('repeated --update keeps a still-packaged user edit until --force', () => {
  const t = sandbox();
  try {
    ship(t);
    const baseline = readLock(t).files[lockKey(MANAGED)].hash;
    fs.appendFileSync(installed(t, MANAGED), '\nUSER EDIT\n');
    for (let cycle = 1; cycle <= 2; cycle++) {
      const kept = ship(t, ['--update']);
      assert.equal(kept.code, 1);
      assert.match(kept.out, /conflict/);
      assert.ok(fs.readFileSync(installed(t, MANAGED), 'utf8').includes('USER EDIT'));
      assert.equal(readLock(t).files[lockKey(MANAGED)].hash, baseline, 'trusted baseline changed');
    }
    const forced = ship(t, ['--update', '--force']);
    assert.equal(forced.code, 0, forced.out);
    assert.ok(!fs.readFileSync(installed(t, MANAGED), 'utf8').includes('USER EDIT'));
  } finally { cleanup(t); }
});

test('update-available by hash: stale disk+lock → --check exit 2, --update re-syncs', () => {
  const t = sandbox();
  try {
    ship(t, ['--kit', 'general,unity']);
    // Simulate an upstream change: rewrite disk to OLD bytes and point the lock
    // at those same old bytes, so source ≠ lock == disk → an available update.
    const rel = 'rules/z-unity-core.md';
    const old = Buffer.from('OLD RULES CONTENT\n');
    fs.writeFileSync(installed(t, rel), old);
    const lock = readLock(t);
    lock.files[lockKey(rel)].hash = sha(old);
    fs.writeFileSync(installed(t, 'zak-lock-z-agent-kit.json'), JSON.stringify(lock, null, 2) + '\n');

    const chk = ship(t, ['--check']);
    assert.equal(chk.code, 2, chk.out);
    assert.match(chk.out, /z-unity-core\.md/);

    assert.equal(ship(t, ['--update']).code, 0);
    assert.equal(ship(t, ['--check']).code, 0, 'update should re-sync to source');
    assert.equal(readLock(t).files[lockKey(rel)].hash, sha(fs.readFileSync(installed(t, rel))));
  } finally { cleanup(t); }
});

test('--update recreates a deleted managed file', () => {
  const t = sandbox();
  try {
    ship(t, ['--kit', 'general,unity']);
    fs.unlinkSync(installed(t, 'rules/z-unity-code-conventions.md'));
    const r = ship(t, ['--update']);
    assert.equal(r.code, 0);
    assert.ok(fs.existsSync(installed(t, 'rules/z-unity-code-conventions.md')), 'recreated');
  } finally { cleanup(t); }
});

test('a kit installs on request, ignores markers and prunes when excluded', () => {
  const t = sandbox();
  try {
    fs.mkdirSync(path.join(t, 'Assets/Supercent'), { recursive: true });
    ship(t, ['--kit', 'general,unity']);
    assert.ok(!fs.existsSync(installed(t, 'rules/z-supercent.md')), 'a marker never selects a kit');
    ship(t, ['--update', '--kit', 'general,supercent,unity']);
    assert.ok(fs.existsSync(installed(t, 'rules/z-supercent.md')), 'supercent rule installed');
    assert.deepEqual(readLock(t).kits, ["general", "supercent", "unity"]);
    const r = ship(t, ['--update', '--no-kit', 'supercent']);
    assert.equal(r.code, 0, r.out);
    assert.ok(!fs.existsSync(installed(t, 'rules/z-supercent.md')), 'kit rule pruned (I==L)');
    assert.deepEqual(readLock(t).kits, ["general", "unity"]);
  } finally { cleanup(t); }
});
