/**
 * Kit opt-in integration — the explicit --kit/--no-kit surface, driven
 * through the real CLI in a sandbox (helpers shared with ship-project-lifecycle.test.cjs).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { sandbox, ship, installed, readLock, cleanup } = require('./helpers/ship-sandbox.cjs');

test('--kit installs exactly the named kits', () => {
  const t = sandbox();
  try {
    const dry = ship(t, ['--dry-run', '--json', '--kit', 'supercent']);
    assert.equal(dry.code, 0, dry.out);
    const plan = JSON.parse(dry.out);
    assert.deepEqual(plan.local, ["supercent"]);
    assert.ok(plan.operations.some((c) => c.action === 'create' && c.rel === '.claude/rules/z-supercent.md'),
      'kit rule appears in the dry-run plan');
    const inst = ship(t, ['--kit', 'supercent']);
    assert.equal(inst.code, 0, inst.out);
    assert.ok(fs.existsSync(installed(t, 'rules/z-supercent.md')), 'opted-in rule installed');
    assert.deepEqual(readLock(t).kits, ["supercent"]);
  } finally { cleanup(t); }
});

test('unknown --kit name fails loud instead of silently installing nothing', () => {
  const t = sandbox();
  try {
    const bad = ship(t, ['--dry-run', '--kit', 'bogus']);
    assert.equal(bad.code, 1);
  } finally { cleanup(t); }
});

test('an install without --kit installs nothing and asks for one', () => {
  const t = sandbox();
  try {
    for (const args of [[], ['--dry-run'], ['--no-kit', 'unity']]) {
      const none = ship(t, args, { defaultKit: null });
      assert.equal(none.code, 1, none.out);
      assert.match(none.out, /no kits selected; pass --kit <ids>/);
      assert.equal(fs.existsSync(`${t}/.claude`), false, 'nothing is written');
    }
  } finally { cleanup(t); }
});
